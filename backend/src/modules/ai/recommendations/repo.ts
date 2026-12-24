import type { RecommendationKind, RecommendationStatus, RefundReason } from "@chatdukan/shared";
import type { Queryable } from "../../../db/pool.js";

/**
 * Phase 124 (old name 39A, part 4a): the storage of the AI's refund recommendations for the PEOPLE side. Every function runs on the Queryable of an open shop
 * transaction (row security on) and every statement names the shop. The table has no insert right for the API: only the worker, through the database function of
 * migration 51, ever creates a row. A person's two moves (dismiss, convert) carry the version and the status they expect, so two people cannot both decide;
 * `null` means "the recommendation was not open any more". Migration 52 repeats the rules in a trigger (only a person with refunds.approve, only these columns).
 */
export interface RecommendationRow {
  id: string;
  kind: RecommendationKind;
  orderId: string | null;
  paymentId: string | null;
  deliveryId: string | null;
  returnId: string | null;
  currency: string;
  maxRefundableMinor: number;
  suggestedAmountMinor: number;
  reasonCode: RefundReason;
  confidence: "low" | "medium" | "high";
  rationale: string;
  status: RecommendationStatus;
  statusReason: string | null;
  convertedToId: string | null;
  decidedAt: string | null;
  version: number;
  createdAt: string;
}
export interface RecommendationFilter {
  status: RecommendationStatus;
  orderId?: string;
  paymentId?: string;
  limit: number;
}

export interface RecommendationsRepo {
  get(q: Queryable, shopId: string, id: string): Promise<RecommendationRow | null>;
  list(q: Queryable, shopId: string, f: RecommendationFilter): Promise<RecommendationRow[]>;
  /** open -> dismissed, as the person, with an optional reason code. */
  dismiss(
    q: Queryable,
    shopId: string,
    id: string,
    w: { version: number; userId: string; reasonCode: string | null },
  ): Promise<RecommendationRow | null>;
  /** open -> converted, pointing at the refund request the person made. */
  convert(
    q: Queryable,
    shopId: string,
    id: string,
    w: { version: number; userId: string; refundId: string },
  ): Promise<RecommendationRow | null>;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
interface Db {
  id: string;
  kind: RecommendationKind;
  order_id: string | null;
  payment_id: string | null;
  delivery_id: string | null;
  return_id: string | null;
  currency: string;
  max_refundable_minor: string | number;
  suggested_amount_minor: string | number;
  reason_code: RefundReason;
  confidence: "low" | "medium" | "high";
  rationale: string;
  status: RecommendationStatus;
  status_reason: string | null;
  converted_to_id: string | null;
  decided_at: Date | string | null;
  version: number;
  created_at: Date | string;
}
const COLS = `id, kind, order_id, payment_id, evidence ->> 'delivery_id' as delivery_id, evidence ->> 'return_id' as return_id, currency, max_refundable_minor, suggested_amount_minor,
  reason_code, confidence, rationale, status, status_reason, converted_to_id, decided_at, version, created_at`;
const toRow = (r: Db): RecommendationRow => ({
  id: r.id,
  kind: r.kind,
  orderId: r.order_id,
  paymentId: r.payment_id,
  deliveryId: r.delivery_id,
  returnId: r.return_id,
  currency: r.currency,
  maxRefundableMinor: Number(r.max_refundable_minor),
  suggestedAmountMinor: Number(r.suggested_amount_minor),
  reasonCode: r.reason_code,
  confidence: r.confidence,
  rationale: r.rationale,
  status: r.status,
  statusReason: r.status_reason,
  convertedToId: r.converted_to_id,
  decidedAt: r.decided_at === null ? null : iso(r.decided_at),
  version: r.version,
  createdAt: iso(r.created_at),
});

export const pgRecommendationsRepo: RecommendationsRepo = {
  async get(q, shopId, id) {
    const { rows } = await q.query<Db>(
      `select ${COLS} from public.ai_recommendations where shop_id = $1 and id = $2`,
      [shopId, id],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async list(q, shopId, f) {
    const values: unknown[] = [shopId, f.status];
    let where = "shop_id = $1 and status = $2";
    if (f.orderId !== undefined) {
      values.push(f.orderId);
      where += ` and order_id = $${values.length}`;
    }
    if (f.paymentId !== undefined) {
      values.push(f.paymentId);
      where += ` and payment_id = $${values.length}`;
    }
    values.push(f.limit);
    const { rows } = await q.query<Db>(
      `select ${COLS} from public.ai_recommendations where ${where} order by created_at desc, id limit $${values.length}`,
      values,
    );
    return rows.map(toRow);
  },
  async dismiss(q, shopId, id, w) {
    const { rows } = await q.query<Db>(
      `update public.ai_recommendations set status = 'dismissed', status_reason = $4, decided_by = $5
       where shop_id = $1 and id = $2 and version = $3 and status = 'open' returning ${COLS}`,
      [shopId, id, w.version, w.reasonCode, w.userId],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async convert(q, shopId, id, w) {
    const { rows } = await q.query<Db>(
      `update public.ai_recommendations set status = 'converted', converted_to_id = $4, decided_by = $5
       where shop_id = $1 and id = $2 and version = $3 and status = 'open' returning ${COLS}`,
      [shopId, id, w.version, w.refundId, w.userId],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
};
