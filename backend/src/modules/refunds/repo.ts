import type {
  PaymentMethod,
  PaymentStatus,
  RefundMode,
  RefundReason,
  RefundRequester,
  RefundStatus,
} from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

/**
 * Phase 112: the storage of refunds. Every function runs on the Queryable of an open transaction (row security on) and every statement names the shop. A
 * change carries the version and the status it expects, so two writers cannot overwrite each other; `null` means "the refund was not in that state any
 * more". Migration 47 repeats the rules as a second line of defense (including the sum rule with the payment row locked).
 */
export interface RefundRow {
  id: string;
  paymentId: string;
  orderId: string;
  returnId: string | null;
  amountMinor: number;
  currency: string;
  status: RefundStatus;
  mode: RefundMode;
  reasonCode: RefundReason;
  requestedByType: RefundRequester;
  decidedAt: string | null;
  statusReason: string | null;
  externalRefundId: string | null;
  completedAt: string | null;
  version: number;
  idempotencyKey: string;
  createdAt: string;
}
/** What a refund needs to know about its payment. */
export interface PaymentFacts {
  id: string;
  orderId: string;
  status: PaymentStatus;
  methodKey: PaymentMethod;
  providerKey: string | null;
  currency: string;
  amountMinor: number;
  refundedMinor: number;
}
export interface NewRefund {
  paymentId: string;
  orderId: string;
  returnId: string | null;
  amountMinor: number;
  currency: string;
  mode: RefundMode;
  reasonCode: RefundReason;
  requestedByType: RefundRequester;
  idempotencyKey: string;
}
export interface RefundTransitionWrite {
  version: number;
  from: RefundStatus;
  to: RefundStatus;
  reason: string | null;
}

export interface RefundsRepo {
  /** The payment, locked when asked: two refunds of one payment then take turns. */
  payment(
    q: Queryable,
    shopId: string,
    paymentId: string,
    lock: boolean,
  ): Promise<PaymentFacts | null>;
  /** The sum of the payment's refunds that are approved, in progress or completed (a requested refund promises nothing). */
  committedMinor(q: Queryable, shopId: string, paymentId: string): Promise<number>;
  findByKey(q: Queryable, shopId: string, key: string): Promise<RefundRow | null>;
  get(q: Queryable, shopId: string, id: string, lock: boolean): Promise<RefundRow | null>;
  listByPayment(q: Queryable, shopId: string, paymentId: string): Promise<RefundRow[]>;
  listByOrder(q: Queryable, shopId: string, orderId: string): Promise<RefundRow[]>;
  /** The refunds of the shop in the given statuses, newest first (index `refunds_by_status`). */
  listByStatus(
    q: Queryable,
    shopId: string,
    statuses: readonly string[],
    limit: number,
  ): Promise<RefundRow[]>;
  insert(q: Queryable, shopId: string, r: NewRefund): Promise<RefundRow>;
  transition(
    q: Queryable,
    shopId: string,
    id: string,
    w: RefundTransitionWrite,
  ): Promise<RefundRow | null>;
  /** The paid payments of an order (confirmed or partly refunded), oldest first. */
  paidPaymentsOfOrder(q: Queryable, shopId: string, orderId: string): Promise<PaymentFacts[]>;
  /** How many refund requests the AI opened in this shop since `since` (any status). */
  aiRequestsSince(q: Queryable, shopId: string, since: Date): Promise<number>;
}

const num = (v: string | number): number => Number(v);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
interface RefundDb {
  id: string;
  payment_id: string;
  order_id: string;
  return_id: string | null;
  amount_minor: string | number;
  currency: string;
  status: RefundStatus;
  mode: RefundMode;
  reason_code: RefundReason;
  requested_by_type: RefundRequester;
  decided_at: Date | string | null;
  status_reason: string | null;
  external_refund_id: string | null;
  completed_at: Date | string | null;
  version: number;
  idempotency_key: string;
  created_at: Date | string;
}
const COLS =
  "id, payment_id, order_id, return_id, amount_minor, currency, status, mode, reason_code, requested_by_type, decided_at, status_reason, external_refund_id, completed_at, version, idempotency_key, created_at";
const toRefund = (r: RefundDb): RefundRow => ({
  id: r.id,
  paymentId: r.payment_id,
  orderId: r.order_id,
  returnId: r.return_id,
  amountMinor: num(r.amount_minor),
  currency: r.currency,
  status: r.status,
  mode: r.mode,
  reasonCode: r.reason_code,
  requestedByType: r.requested_by_type,
  decidedAt: isoOrNull(r.decided_at),
  statusReason: r.status_reason,
  externalRefundId: r.external_refund_id,
  completedAt: isoOrNull(r.completed_at),
  version: r.version,
  idempotencyKey: r.idempotency_key,
  createdAt: iso(r.created_at),
});

export const pgRefundsRepo: RefundsRepo = {
  async payment(q, shopId, paymentId, lock) {
    const { rows } = await q.query<{
      id: string;
      order_id: string;
      status: PaymentStatus;
      method_key: PaymentMethod;
      provider_key: string | null;
      currency: string;
      amount_minor: string | number;
      refunded_minor: string | number;
    }>(
      `select id, order_id, status, method_key, provider_key, currency, amount_minor, refunded_minor from public.payments where shop_id = $1 and id = $2${lock ? " for update" : ""}`,
      [shopId, paymentId],
    );
    const r = rows[0];
    return r
      ? {
          id: r.id,
          orderId: r.order_id,
          status: r.status,
          methodKey: r.method_key,
          providerKey: r.provider_key,
          currency: r.currency,
          amountMinor: num(r.amount_minor),
          refundedMinor: num(r.refunded_minor),
        }
      : null;
  },
  async paidPaymentsOfOrder(q, shopId, orderId) {
    const { rows } = await q.query<{ id: string }>(
      "select id from public.payments where shop_id = $1 and order_id = $2 and status in ('confirmed', 'partially_refunded') order by created_at, id",
      [shopId, orderId],
    );
    const out: PaymentFacts[] = [];
    for (const r of rows) {
      const p = await pgRefundsRepo.payment(q, shopId, r.id, false);
      if (p) out.push(p);
    }
    return out;
  },
  async committedMinor(q, shopId, paymentId) {
    const { rows } = await q.query<{ total: string | number }>(
      "select coalesce(sum(amount_minor), 0) as total from public.refunds where shop_id = $1 and payment_id = $2 and status in ('approved', 'processing', 'completed')",
      [shopId, paymentId],
    );
    return num(rows[0]?.total ?? 0);
  },
  async findByKey(q, shopId, key) {
    const { rows } = await q.query<RefundDb>(
      `select ${COLS} from public.refunds where shop_id = $1 and idempotency_key = $2`,
      [shopId, key],
    );
    return rows[0] ? toRefund(rows[0]) : null;
  },
  async get(q, shopId, id, lock) {
    const { rows } = await q.query<RefundDb>(
      `select ${COLS} from public.refunds where shop_id = $1 and id = $2${lock ? " for update" : ""}`,
      [shopId, id],
    );
    return rows[0] ? toRefund(rows[0]) : null;
  },
  async listByPayment(q, shopId, paymentId) {
    const { rows } = await q.query<RefundDb>(
      `select ${COLS} from public.refunds where shop_id = $1 and payment_id = $2 order by created_at, id`,
      [shopId, paymentId],
    );
    return rows.map(toRefund);
  },
  async listByOrder(q, shopId, orderId) {
    const { rows } = await q.query<RefundDb>(
      `select ${COLS} from public.refunds where shop_id = $1 and order_id = $2 order by created_at, id`,
      [shopId, orderId],
    );
    return rows.map(toRefund);
  },
  async listByStatus(q, shopId, statuses, limit) {
    const { rows } = await q.query<RefundDb>(
      `select ${COLS} from public.refunds where shop_id = $1 and status = any($2::text[]) order by created_at desc, id limit $3`,
      [shopId, [...statuses], limit],
    );
    return rows.map(toRefund);
  },
  async insert(q, shopId, r) {
    const { rows } = await q.query<RefundDb>(
      `insert into public.refunds (shop_id, payment_id, order_id, return_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning ${COLS}`,
      [
        shopId,
        r.paymentId,
        r.orderId,
        r.returnId,
        r.amountMinor,
        r.currency,
        r.mode,
        r.reasonCode,
        r.requestedByType,
        r.idempotencyKey,
      ],
    );
    return toRefund(rows[0] as RefundDb);
  },
  async transition(q, shopId, id, w) {
    const { rows } = await q.query<RefundDb>(
      `update public.refunds set status = $5, status_reason = $6, version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = $4
        returning ${COLS}`,
      [shopId, id, w.version, w.from, w.to, w.reason],
    );
    return rows[0] ? toRefund(rows[0]) : null;
  },
  async aiRequestsSince(q, shopId, since) {
    const { rows } = await q.query<{ n: string | number }>(
      "select count(*) as n from public.refunds where shop_id = $1 and requested_by_type = 'ai' and created_at >= $2",
      [shopId, since],
    );
    return num(rows[0]?.n ?? 0);
  },
};
