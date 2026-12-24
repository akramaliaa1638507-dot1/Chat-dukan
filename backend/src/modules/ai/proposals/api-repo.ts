import { z } from "zod";
import type { ProposalStatus } from "@chatdukan/shared";
import type { Queryable } from "../../../db/pool.js";

/**
 * Phase 33C-3a: the SQL of the proposals API (migration 36), on the transaction of a signed-in member (actor `user`, shop and person of the
 * transaction). Row security pins every statement to the shop; every statement names the shop anyway. The only column a person's decision
 * writes is `status` with `decided_by` and `decided_at` (the column rights of migration 36); the trigger of the table checks the person, the
 * `ai.approve` permission, the state and the expiry again.
 */
export interface ProposalRow {
  id: string;
  tool_key: string;
  summary: string;
  status: ProposalStatus;
  status_reason: string | null;
  input: Record<string, unknown>;
  agent_id: string;
  run_id: string;
  evidence_count: number;
  decided_by: string | null;
  decided_at: Date | string | null;
  executed_at: Date | string | null;
  created_at: Date | string;
  expires_at: Date | string;
  expired: boolean;
}

export type DecidedStatus = "approved" | "rejected" | "cancelled";

export interface ProposalApiRepo {
  /** Newest first, at most 100, optionally one status. */
  list(q: Queryable, shopId: string, status?: ProposalStatus): Promise<ProposalRow[]>;
  /** Null when the proposal is not in this shop. `lock` takes the row for the rest of the transaction (a decision reads it first). */
  get(q: Queryable, shopId: string, id: string, lock?: boolean): Promise<ProposalRow | null>;
  /** Moves a waiting proposal to a decision. Null when it is no longer `proposed` or not in this shop (nothing is written). */
  decide(
    q: Queryable,
    shopId: string,
    id: string,
    status: DecidedStatus,
    userId: string,
  ): Promise<ProposalRow | null>;
}

const dateish = z.union([z.date(), z.string()]);
const row = z.object({
  id: z.string(),
  tool_key: z.string(),
  summary: z.string(),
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
  status_reason: z.string().nullable(),
  input: z.record(z.string(), z.unknown()),
  agent_id: z.string(),
  run_id: z.string(),
  evidence_count: z.coerce.number().int().min(0),
  decided_by: z.string().nullable(),
  decided_at: dateish.nullable(),
  executed_at: dateish.nullable(),
  created_at: dateish,
  expires_at: dateish,
  expired: z.boolean(),
});

const COLUMNS = `id, tool_key, summary, status, status_reason, input, agent_id, run_id, jsonb_array_length(evidence) as evidence_count,
  decided_by, decided_at, executed_at, created_at, expires_at, (status = 'proposed' and expires_at <= now()) as expired`;

export const pgProposalApiRepo: ProposalApiRepo = {
  async list(q, shopId, status) {
    const { rows } = await q.query(
      `select ${COLUMNS} from public.ai_action_proposals where shop_id = $1 and ($2::text is null or status = $2) order by created_at desc, id limit 100`,
      [shopId, status ?? null],
    );
    return rows.map((r) => row.parse(r));
  },
  async get(q, shopId, id, lock = false) {
    const { rows } = await q.query(
      `select ${COLUMNS} from public.ai_action_proposals where shop_id = $1 and id = $2${lock ? " for update" : ""}`,
      [shopId, id],
    );
    return rows[0] ? row.parse(rows[0]) : null;
  },
  async decide(q, shopId, id, status, userId) {
    const { rows } = await q.query(
      `update public.ai_action_proposals set status = $3, decided_by = $4, decided_at = now()
       where shop_id = $1 and id = $2 and status = 'proposed'
       returning ${COLUMNS}`,
      [shopId, id, status, userId],
    );
    return rows[0] ? row.parse(rows[0]) : null;
  },
};
