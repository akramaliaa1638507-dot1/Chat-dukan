import type { ProposalStatus } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { AgentState } from "../tools/access.js";
import { evaluateToolAccess } from "../tools/access.js";
import type { ToolRegistry } from "../tools/registry.js";
import { proposableToolProblem, proposalInputValueProblem } from "./rules.js";

/**
 * Phase 33C-3b-1: running ONE approved proposal (docs/05 section 7.2 rules 3 and 4). Called by the worker for the event the approval wrote.
 * Two transactions, both as the agent (actor `ai`, shop of the proposal):
 *   A. lock the row; only an `approved` one goes on (anything else is a repeat and is skipped); re-validate EVERYTHING as it is now (tool still
 *      registered, sensitive and proposable; input still valid; approver still an active member with `ai.approve` AND the tool's permission;
 *      agent active, granted, autonomy 3, not switched off); then `approved` to `executing` and COMMIT. A failed check is `failed` with a code.
 *   B. run the tool with the key `proposal:<id>` inside a savepoint, then `executing` to `executed` in the same transaction as its effect. An
 *      error or a bad output undoes the effect and the proposal is `failed`.
 * `executing` is committed BEFORE the tool runs, so a repeat of the event can never run it a second time: if the worker dies in between, the
 * proposal stays `executing` (at most once, never twice) and the sweeper of 33C-3b-2 closes it. Nothing here calls a model.
 */

export interface ExecRow {
  id: string;
  shopId: string;
  agentId: string;
  runId: string;
  toolKey: string;
  input: unknown;
  status: ProposalStatus;
  /** True when its time has passed. */
  pastExpiry: boolean;
  decidedBy: string | null;
  /** The number of the call that made the proposal in its run (the call index of the effect), when there is one. */
  callSeq: number | null;
}

export type ExecAudit = {
  action: "ai.proposal.execute" | "ai.proposal.fail" | "ai.proposal.expire";
  row: ExecRow;
  reason: string | null;
};

/** The database side, on the one transaction of a phase. The pg version is in exec-repo.ts. */
export interface ExecPort {
  q: Queryable;
  /** The row of this shop, locked for the rest of the transaction. Null when it is not in this shop. */
  lock(shopId: string, proposalId: string): Promise<ExecRow | null>;
  agent(agentId: string): Promise<AgentState | null>;
  grant(
    agentId: string,
    toolKey: string,
  ): Promise<{ enabled: boolean; limits: Record<string, unknown> } | null>;
  blocked(agent: AgentState, shopId: string, toolKey: string): Promise<boolean>;
  /** The permissions of an ACTIVE member of the shop, or null when the person is not one. */
  memberPermissions(shopId: string, userId: string): Promise<string[] | null>;
  move(
    shopId: string,
    proposalId: string,
    to: "executing" | "executed" | "failed" | "expired",
    reason: string | null,
  ): Promise<void>;
  savepoint(): Promise<void>;
  rollbackToSavepoint(): Promise<void>;
  releaseSavepoint(): Promise<void>;
  audit(entry: ExecAudit): Promise<void>;
}

export type ExecOutcome =
  | { status: "skipped"; why: "not_found" | "not_approved" | "not_executing" }
  | { status: "expired" }
  | { status: "failed"; reason: string }
  | { status: "executed" };

class ToolFailure extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export async function runApprovedProposal(
  deps: {
    registry: Pick<ToolRegistry, "get">;
    tx: Pick<TxRunner, "inAgentTx">;
    portFor: (q: Queryable) => ExecPort;
  },
  call: { shopId: string; proposalId: string },
): Promise<ExecOutcome> {
  const { shopId, proposalId } = call;

  type Ready = { kind: "ready"; row: ExecRow; input: unknown; limits: Record<string, unknown> };
  const a = await deps.tx.inAgentTx(
    shopId,
    async (q): Promise<Ready | { kind: "done"; outcome: ExecOutcome }> => {
      const port = deps.portFor(q);
      const row = await port.lock(shopId, proposalId);
      if (!row) return { kind: "done", outcome: { status: "skipped", why: "not_found" } };
      if (row.status !== "approved")
        return { kind: "done", outcome: { status: "skipped", why: "not_approved" } };
      if (row.pastExpiry) {
        await port.move(shopId, proposalId, "expired", null);
        await port.audit({ action: "ai.proposal.expire", row, reason: null });
        return { kind: "done", outcome: { status: "expired" } };
      }
      const fail = async (reason: string): Promise<{ kind: "done"; outcome: ExecOutcome }> => {
        await port.move(shopId, proposalId, "failed", reason);
        await port.audit({ action: "ai.proposal.fail", row, reason });
        return { kind: "done", outcome: { status: "failed", reason } };
      };

      const tool = deps.registry.get(row.toolKey);
      if (
        !tool ||
        tool.riskClass !== "sensitive" ||
        !tool.execute ||
        proposableToolProblem(tool) !== null
      )
        return fail("tool_unavailable");
      const parsed = tool.inputSchema.safeParse(row.input);
      if (!parsed.success || proposalInputValueProblem(parsed.data) !== null)
        return fail("input_invalid");
      if (row.decidedBy === null) return fail("approver_unknown");
      const permissions = await port.memberPermissions(shopId, row.decidedBy);
      if (!permissions || !permissions.includes("ai.approve"))
        return fail("approver_lost_permission");
      const agent = await port.agent(row.agentId);
      if (!agent) return fail("agent_unavailable");
      const grant = await port.grant(row.agentId, row.toolKey);
      const blocked = await port.blocked(agent, shopId, row.toolKey);
      // The same rule as the call itself, now with the APPROVER as the person: scope, agent active, kill switch, grant, autonomy, permission.
      const access = evaluateToolAccess({
        registry: deps.registry as ToolRegistry,
        toolKey: row.toolKey,
        agent,
        runShopId: shopId,
        grant,
        blocked,
        principal: { kind: "human", permissions },
      });
      if (!access.allowed) return fail(access.reason);

      await port.move(shopId, proposalId, "executing", null);
      return { kind: "ready", row, input: parsed.data, limits: grant?.limits ?? {} };
    },
  );
  if (a.kind === "done") return a.outcome;

  return deps.tx.inAgentTx(shopId, async (q): Promise<ExecOutcome> => {
    const port = deps.portFor(q);
    const row = await port.lock(shopId, proposalId);
    if (!row || row.status !== "executing") return { status: "skipped", why: "not_executing" };
    const tool = deps.registry.get(row.toolKey);
    if (!tool?.execute) {
      await port.move(shopId, proposalId, "failed", "tool_unavailable");
      await port.audit({ action: "ai.proposal.fail", row, reason: "tool_unavailable" });
      return { status: "failed", reason: "tool_unavailable" };
    }
    await port.savepoint();
    try {
      const raw = await tool.execute(
        {
          q,
          shopId,
          agentId: row.agentId,
          runId: row.runId,
          callIndex: row.callSeq ?? 1,
          effectKey: `proposal:${proposalId}`,
          limits: a.limits,
        },
        a.input,
      );
      if (!tool.outputSchema.safeParse(raw).success) throw new ToolFailure("bad_output");
    } catch (e) {
      await port.rollbackToSavepoint();
      const reason = e instanceof ToolFailure ? e.reason : "tool_error";
      await port.move(shopId, proposalId, "failed", reason);
      await port.audit({ action: "ai.proposal.fail", row, reason });
      return { status: "failed", reason };
    }
    await port.releaseSavepoint();
    await port.move(shopId, proposalId, "executed", null);
    await port.audit({ action: "ai.proposal.execute", row, reason: null });
    return { status: "executed" };
  });
}
