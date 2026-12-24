import { z } from "zod";
import { writeAudit } from "../../../audit/audit-log.js";
import type { Queryable } from "../../../db/pool.js";
import { EXECUTING_LOST_MINUTES } from "./sweep.js";
import type { StaleRow, SweepPort } from "./sweep.js";

/**
 * Phase 33C-3b-2: the SQL of the sweep (migration 37, rights of `app_worker` from migration 36). Runs as the SYSTEM actor (`inJobTx`), because
 * the sweep belongs to no agent run: the trigger of the table lets `system` and `ai` close a proposal after the decision, nobody else.
 * The list of shops is one narrow cross-shop read of a security definer function (shop ids only); everything else is inside one shop.
 */
const row = z.object({
  id: z.string(),
  shop_id: z.string(),
  agent_id: z.string(),
  run_id: z.string(),
  tool_key: z.string(),
  status: z.enum(["proposed", "approved", "executing"]),
});

export async function pgShopsWithStaleProposals(q: Queryable, limit: number): Promise<string[]> {
  const { rows } = await q.query<{ shop_id: string }>(
    "select shop_id from private.shops_with_stale_proposals($1, $2)",
    [limit, EXECUTING_LOST_MINUTES],
  );
  return rows.map((r) => r.shop_id);
}

export function pgSweepPort(q: Queryable): SweepPort {
  return {
    async lockStale(shopId, limit) {
      const { rows } = await q.query(
        `select id, shop_id, agent_id, run_id, tool_key, status
           from public.ai_action_proposals
          where shop_id = $1
            and ((status in ('proposed', 'approved') and expires_at <= now())
              or (status = 'executing' and state_changed_at <= now() - make_interval(mins => $3)))
          order by expires_at, id
          limit $2
            for update skip locked`,
        [shopId, limit, EXECUTING_LOST_MINUTES],
      );
      return rows.map((r): StaleRow => {
        const p = row.parse(r);
        return {
          id: p.id,
          shopId: p.shop_id,
          agentId: p.agent_id,
          runId: p.run_id,
          toolKey: p.tool_key,
          status: p.status,
        };
      });
    },
    async move(shopId, proposalId, from, to, reason) {
      const { rows } = await q.query(
        "update public.ai_action_proposals set status = $4, status_reason = $5 where shop_id = $1 and id = $2 and status = $3 returning id",
        [shopId, proposalId, from, to, reason],
      );
      return rows.length === 1;
    },
    async audit({ action, row: r, reason }) {
      await writeAudit(q, {
        shopId: r.shopId,
        actor: { type: "system" },
        action,
        entityType: "ai_action_proposal",
        entityId: r.id,
        before: { status: r.status },
        after: {
          tool_key: r.toolKey,
          agent_id: r.agentId,
          run_id: r.runId,
          swept: true,
          ...(reason ? { reason } : {}),
        },
      });
    },
  };
}
