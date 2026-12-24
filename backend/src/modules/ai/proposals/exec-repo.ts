import { z } from "zod";
import { writeAudit } from "../../../audit/audit-log.js";
import type { Queryable } from "../../../db/pool.js";
import { pgToolStore } from "../tools/store.js";
import type { ExecPort, ExecRow } from "./execute.js";

/**
 * Phase 33C-3b-1: the SQL of the execution port (migration 36 rights of `app_worker`), on the transaction of one phase (actor `ai`, shop of the
 * proposal). The questions about the agent, its grant, the kill switch and the savepoint are the ones of the tool executor (`pgToolStore`), so
 * a proposal is checked by the same code as a call. A member's permissions come from `private.member_permissions`, the function the trigger of
 * the table uses too.
 */
const rowSchema = z.object({
  id: z.string(),
  shop_id: z.string(),
  agent_id: z.string(),
  run_id: z.string(),
  tool_key: z.string(),
  input: z.unknown(),
  status: z.enum([
    "proposed",
    "approved",
    "rejected",
    "expired",
    "executing",
    "executed",
    "failed",
    "cancelled",
  ]),
  past_expiry: z.boolean(),
  decided_by: z.string().nullable(),
  call_seq: z.number().int().nullable(),
});
const permsRow = z.object({ perms: z.array(z.string()).nullable() });

export function pgExecPort(q: Queryable, disabledScopes: readonly string[]): ExecPort {
  const store = pgToolStore(q, disabledScopes);
  return {
    q,
    async lock(shopId, proposalId) {
      const { rows } = await q.query(
        `select p.id, p.shop_id, p.agent_id, p.run_id, p.tool_key, p.input, p.status, (p.expires_at <= now()) as past_expiry, p.decided_by,
                (select c.seq from public.ai_tool_calls c where c.proposal_id = p.id order by c.seq limit 1) as call_seq
           from public.ai_action_proposals p where p.shop_id = $1 and p.id = $2 for update of p`,
        [shopId, proposalId],
      );
      if (!rows[0]) return null;
      const r = rowSchema.parse(rows[0]);
      const out: ExecRow = {
        id: r.id,
        shopId: r.shop_id,
        agentId: r.agent_id,
        runId: r.run_id,
        toolKey: r.tool_key,
        input: r.input,
        status: r.status,
        pastExpiry: r.past_expiry,
        decidedBy: r.decided_by,
        callSeq: r.call_seq,
      };
      return out;
    },
    agent: (agentId) => store.loadAgent(agentId),
    async grant(agentId, toolKey) {
      const g = await store.loadGrant(agentId, toolKey);
      return g ? { enabled: g.enabled, limits: g.limits } : null;
    },
    blocked: (agent, shopId, toolKey) =>
      store.isBlocked({ shopId, agentKind: agent.kind, toolKey }),
    async memberPermissions(shopId, userId) {
      const { rows } = await q.query("select private.member_permissions($1, $2) as perms", [
        shopId,
        userId,
      ]);
      return rows[0] ? permsRow.parse(rows[0]).perms : null;
    },
    async move(shopId, proposalId, to, reason) {
      const { rows } = await q.query(
        "update public.ai_action_proposals set status = $3, status_reason = $4 where shop_id = $1 and id = $2 returning id",
        [shopId, proposalId, to, reason],
      );
      if (rows.length !== 1) throw new Error("proposal state not written");
    },
    savepoint: () => store.savepoint(),
    rollbackToSavepoint: () => store.rollbackToSavepoint(),
    releaseSavepoint: () => store.releaseSavepoint(),
    async audit({ action, row, reason }) {
      await writeAudit(q, {
        shopId: row.shopId,
        actor: {
          type: "ai",
          id: row.agentId,
          agentRunId: row.runId,
          ...(row.decidedBy ? { approvedBy: row.decidedBy } : {}),
        },
        action,
        entityType: "ai_action_proposal",
        entityId: row.id,
        before: null,
        after: { tool_key: row.toolKey, ...(reason ? { reason } : {}) },
      });
    },
  };
}
