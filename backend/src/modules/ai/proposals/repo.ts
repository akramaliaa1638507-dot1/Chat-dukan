import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import type { NewProposalRow, ProposalPort } from "./service.js";

/** Phase 33C-2: the SQL of the proposal port, on the transaction of one tool call (actor `ai`). Migration 36 holds the rules in the database. */
const idRow = z.object({ id: z.string().uuid() });
const countRow = z.object({ n: z.coerce.number().int().min(0) });
const existsRow = z.object({ found: z.boolean() });

export function pgProposalPort(q: Queryable): ProposalPort {
  return {
    async lockShop(shopId) {
      await q.query(
        "select pg_advisory_xact_lock(hashtextextended('ai_action_proposals:' || $1::text, 0))",
        [shopId],
      );
    },
    async countOpen(shopId) {
      const { rows } = await q.query(
        "select count(*) as n from public.ai_action_proposals where shop_id = $1 and status = 'proposed' and expires_at > now()",
        [shopId],
      );
      return countRow.parse(rows[0]).n;
    },
    async hasOpenTwin(shopId, toolKey, input) {
      const { rows } = await q.query(
        "select exists (select 1 from public.ai_action_proposals where shop_id = $1 and tool_key = $2 and input = $3::jsonb and status = 'proposed' and expires_at > now()) as found",
        [shopId, toolKey, JSON.stringify(input)],
      );
      return existsRow.parse(rows[0]).found;
    },
    async evidenceIds(runId, limit) {
      const { rows } = await q.query(
        "select id from public.ai_tool_calls where run_id = $1 and risk_class = 'read' and outcome = 'executed' order by seq limit $2",
        [runId, limit],
      );
      return rows.map((r) => idRow.parse(r).id);
    },
    async insert(r: NewProposalRow) {
      const { rows } = await q.query(
        `insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary, evidence, expires_at)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, now() + make_interval(hours => $8))
         returning id`,
        [
          r.shopId,
          r.agentId,
          r.runId,
          r.toolKey,
          JSON.stringify(r.input),
          r.summary,
          JSON.stringify(r.evidence),
          r.ttlHours,
        ],
      );
      return idRow.parse(rows[0]).id;
    },
  };
}
