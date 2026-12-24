import { z } from "zod";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { isAiBlocked } from "../kill-switch.js";
import { toolRegistry } from "./registry.js";
import type { ToolRegistry } from "./registry.js";
import { createToolExecutor } from "./executor.js";
import type { CallRecord, RecordedCall, RunFacts, ToolExecutor, ToolStore } from "./executor.js";
import type { AgentState } from "./access.js";
import { createProposal } from "../proposals/service.js";
import { pgProposalPort } from "../proposals/repo.js";

const runRow = z.object({
  agent_id: z.string(),
  shop_id: z.string().nullable(),
  scope_type: z.enum(["shop", "platform"]),
  status: z.string(),
});
const agentRow = z.object({
  scope_type: z.enum(["shop", "platform"]),
  shop_id: z.string().nullable(),
  kind: z.enum(["customer_chat", "merchant_assistant", "company_assistant"]),
  status: z.enum(["active", "paused", "disabled"]),
  autonomy_level: z.number().int().min(0).max(3),
});
const grantRow = z.object({ enabled: z.boolean(), limits: z.record(z.string(), z.unknown()) });
const callRow = z.object({
  seq: z.number().int(),
  outcome: z.enum(["executed", "refused", "proposed", "failed"]),
  tool_key: z.string(),
  input_hash: z.string(),
});

/** The real store: plain SQL on the transaction of one tool call (actor `ai`, shop of the run). */
export function pgToolStore(q: Queryable, disabledScopes: readonly string[]): ToolStore {
  return {
    q,
    async loadRun(runId): Promise<RunFacts | null> {
      const { rows } = await q.query(
        "select agent_id, shop_id, scope_type, status from public.ai_agent_runs where id = $1",
        [runId],
      );
      if (!rows[0]) return null;
      const r = runRow.parse(rows[0]);
      return { agentId: r.agent_id, shopId: r.shop_id, scope: r.scope_type, status: r.status };
    },
    async loadAgent(agentId): Promise<AgentState | null> {
      const { rows } = await q.query(
        "select scope_type, shop_id, kind, status, autonomy_level from public.ai_agents where id = $1",
        [agentId],
      );
      if (!rows[0]) return null;
      const a = agentRow.parse(rows[0]);
      return {
        scope: a.scope_type,
        shopId: a.shop_id,
        kind: a.kind,
        status: a.status,
        autonomyLevel: a.autonomy_level as AgentState["autonomyLevel"],
      };
    },
    async loadGrant(agentId, toolKey) {
      const { rows } = await q.query(
        "select enabled, limits from public.ai_tool_grants where agent_id = $1 and tool_key = $2",
        [agentId, toolKey],
      );
      return rows[0] ? grantRow.parse(rows[0]) : null;
    },
    async findCall(agentId, idempotencyKey): Promise<RecordedCall | null> {
      const { rows } = await q.query(
        "select seq, outcome, tool_key, input_hash from public.ai_tool_calls where agent_id = $1 and idempotency_key = $2",
        [agentId, idempotencyKey],
      );
      if (!rows[0]) return null;
      const c = callRow.parse(rows[0]);
      return { seq: c.seq, outcome: c.outcome, toolKey: c.tool_key, inputHash: c.input_hash };
    },
    async isBlocked(target) {
      // A savepoint keeps the transaction usable when the question itself fails (isAiBlocked then answers "blocked").
      await q.query("savepoint ai_blocked_check");
      const blocked = await isAiBlocked(q, disabledScopes, {
        scope: "shop",
        shopId: target.shopId,
        agentKind: target.agentKind,
        toolKey: target.toolKey,
      });
      if (blocked) {
        try {
          await q.query("rollback to savepoint ai_blocked_check");
        } catch {
          /* transaction already unusable: the next write fails and the call throws */
        }
      } else {
        await q.query("release savepoint ai_blocked_check");
      }
      return blocked;
    },
    async insertCall(r: CallRecord) {
      await q.query(
        `insert into public.ai_tool_calls
           (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, input_redacted, outcome, refusal_reason, proposal_id, idempotency_key)
         values ($1, $2, $3, 'shop', $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)`,
        [
          r.runId,
          r.seq,
          r.agentId,
          r.shopId,
          r.toolKey,
          r.riskClass,
          r.inputHash,
          JSON.stringify(r.inputRedacted),
          r.outcome,
          r.refusalReason,
          r.proposalId,
          r.idempotencyKey,
        ],
      );
    },
    async bumpRunToolCalls(runId) {
      await q.query("update public.ai_agent_runs set tool_calls = tool_calls + 1 where id = $1", [
        runId,
      ]);
    },
    async savepoint() {
      await q.query("savepoint tool_call");
    },
    async rollbackToSavepoint() {
      await q.query("rollback to savepoint tool_call");
    },
    async releaseSavepoint() {
      await q.query("release savepoint tool_call");
    },
  };
}

/** The executor wired to the database: every call is ONE transaction as the agent (actor `ai`). */
export function createPgToolExecutor(deps: {
  tx: TxRunner;
  disabledScopes: readonly string[];
  registry?: ToolRegistry;
}): ToolExecutor {
  return createToolExecutor({
    registry: deps.registry ?? toolRegistry,
    inTx: (shopId, fn) => deps.tx.inAgentTx(shopId, (q) => fn(pgToolStore(q, deps.disabledScopes))),
    // Phase 33C-2: a sensitive tool becomes an action proposal in the same transaction as its call record.
    propose: (store, call) =>
      createProposal(pgProposalPort(store.q), {
        shopId: call.shopId,
        agentId: call.agentId,
        runId: call.runId,
        tool: call.tool,
        input: call.input,
      }),
  });
}
