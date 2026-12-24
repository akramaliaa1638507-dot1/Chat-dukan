import type { RefundReason, RefundRequester, ReturnOutcome, ReturnStatus } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

/**
 * Phase 113: the storage of returns. Every function runs on the Queryable of an open transaction (row security on) and every statement names the shop. A change
 * carries the version and the status it expects; `null` means "the return was not in that state any more". Migration 47 repeats the move rules as a second line
 * of defense.
 */
export interface ReturnRow {
  id: string;
  orderId: string;
  status: ReturnStatus;
  requestedByType: RefundRequester;
  reasonCode: RefundReason;
  outcome: ReturnOutcome | null;
  statusReason: string | null;
  decidedAt: string | null;
  receivedAt: string | null;
  closedAt: string | null;
  version: number;
  idempotencyKey: string;
  createdAt: string;
}
export interface ReturnItemRow {
  orderItemId: string;
  quantity: number;
}
export interface OrderForReturn {
  id: string;
  status: string;
  /** when the order became `completed` (the start of the return window), or null */ completedAt:
    string | null;
}
export interface NewReturn {
  orderId: string;
  requestedByType: RefundRequester;
  reasonCode: RefundReason;
  idempotencyKey: string;
}
export interface ReturnTransitionWrite {
  version: number;
  from: ReturnStatus;
  to: ReturnStatus;
  reason: string | null;
  outcome: ReturnOutcome | null;
}

export interface ReturnsRepo {
  order(q: Queryable, shopId: string, orderId: string): Promise<OrderForReturn | null>;
  /** The lines of the order with the number ordered. */
  orderItems(
    q: Queryable,
    shopId: string,
    orderId: string,
  ): Promise<{ id: string; quantity: number }[]>;
  /** The shop's return window in days (0 = no returns), or null when the shop has no settings row (the default applies). */
  windowDays(q: Queryable, shopId: string): Promise<number | null>;
  /** How many of each line are already claimed by other returns of the order: not rejected, and not closed without the item. */
  claimedQuantities(q: Queryable, shopId: string, orderId: string): Promise<Map<string, number>>;
  hasOpenReturn(q: Queryable, shopId: string, orderId: string): Promise<boolean>;
  findByKey(q: Queryable, shopId: string, key: string): Promise<ReturnRow | null>;
  get(q: Queryable, shopId: string, id: string, lock: boolean): Promise<ReturnRow | null>;
  listByOrder(q: Queryable, shopId: string, orderId: string): Promise<ReturnRow[]>;
  items(q: Queryable, shopId: string, returnId: string): Promise<ReturnItemRow[]>;
  insert(q: Queryable, shopId: string, r: NewReturn): Promise<ReturnRow>;
  insertItem(q: Queryable, shopId: string, returnId: string, item: ReturnItemRow): Promise<void>;
  transition(
    q: Queryable,
    shopId: string,
    id: string,
    w: ReturnTransitionWrite,
  ): Promise<ReturnRow | null>;
  /** Approved returns whose item did not come before `before`, oldest first, locked (`skip locked`). */
  staleApproved(q: Queryable, shopId: string, before: Date, limit: number): Promise<ReturnRow[]>;
}

const num = (v: string | number): number => Number(v);
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
interface ReturnDb {
  id: string;
  order_id: string;
  status: ReturnStatus;
  requested_by_type: RefundRequester;
  reason_code: RefundReason;
  outcome: ReturnOutcome | null;
  status_reason: string | null;
  decided_at: Date | string | null;
  received_at: Date | string | null;
  closed_at: Date | string | null;
  version: number;
  idempotency_key: string;
  created_at: Date | string;
}
const COLS =
  "id, order_id, status, requested_by_type, reason_code, outcome, status_reason, decided_at, received_at, closed_at, version, idempotency_key, created_at";
const toReturn = (r: ReturnDb): ReturnRow => ({
  id: r.id,
  orderId: r.order_id,
  status: r.status,
  requestedByType: r.requested_by_type,
  reasonCode: r.reason_code,
  outcome: r.outcome,
  statusReason: r.status_reason,
  decidedAt: isoOrNull(r.decided_at),
  receivedAt: isoOrNull(r.received_at),
  closedAt: isoOrNull(r.closed_at),
  version: r.version,
  idempotencyKey: r.idempotency_key,
  createdAt: iso(r.created_at),
});

export const pgReturnsRepo: ReturnsRepo = {
  async order(q, shopId, orderId) {
    const { rows } = await q.query<{
      id: string;
      status: string;
      completed_at: Date | string | null;
    }>(
      `select o.id, o.status,
              (select max(e.created_at) from public.order_events e where e.shop_id = o.shop_id and e.order_id = o.id and e.to_status = 'completed') as completed_at
         from public.orders o where o.shop_id = $1 and o.id = $2`,
      [shopId, orderId],
    );
    const r = rows[0];
    return r ? { id: r.id, status: r.status, completedAt: isoOrNull(r.completed_at) } : null;
  },
  async orderItems(q, shopId, orderId) {
    const { rows } = await q.query<{ id: string; quantity: string | number }>(
      "select id, quantity from public.order_items where shop_id = $1 and order_id = $2 order by id",
      [shopId, orderId],
    );
    return rows.map((r) => ({ id: r.id, quantity: num(r.quantity) }));
  },
  async windowDays(q, shopId) {
    const { rows } = await q.query<{ return_window_days: string | number }>(
      "select return_window_days from public.shop_settings where shop_id = $1",
      [shopId],
    );
    return rows[0] ? num(rows[0].return_window_days) : null;
  },
  async claimedQuantities(q, shopId, orderId) {
    const { rows } = await q.query<{ order_item_id: string; total: string | number }>(
      `select i.order_item_id, sum(i.quantity) as total
         from public.return_items i join public.returns t on t.shop_id = i.shop_id and t.id = i.return_id
        where i.shop_id = $1 and t.order_id = $2 and t.status <> 'rejected' and t.outcome is distinct from 'item_never_sent'
        group by i.order_item_id`,
      [shopId, orderId],
    );
    return new Map(rows.map((r) => [r.order_item_id, num(r.total)] as const));
  },
  async hasOpenReturn(q, shopId, orderId) {
    const { rows } = await q.query<{ found: boolean }>(
      "select exists (select 1 from public.returns where shop_id = $1 and order_id = $2 and status in ('requested', 'approved', 'received')) as found",
      [shopId, orderId],
    );
    return rows[0]?.found === true;
  },
  async findByKey(q, shopId, key) {
    const { rows } = await q.query<ReturnDb>(
      `select ${COLS} from public.returns where shop_id = $1 and idempotency_key = $2`,
      [shopId, key],
    );
    return rows[0] ? toReturn(rows[0]) : null;
  },
  async get(q, shopId, id, lock) {
    const { rows } = await q.query<ReturnDb>(
      `select ${COLS} from public.returns where shop_id = $1 and id = $2${lock ? " for update" : ""}`,
      [shopId, id],
    );
    return rows[0] ? toReturn(rows[0]) : null;
  },
  async listByOrder(q, shopId, orderId) {
    const { rows } = await q.query<ReturnDb>(
      `select ${COLS} from public.returns where shop_id = $1 and order_id = $2 order by created_at, id`,
      [shopId, orderId],
    );
    return rows.map(toReturn);
  },
  async items(q, shopId, returnId) {
    const { rows } = await q.query<{ order_item_id: string; quantity: string | number }>(
      "select order_item_id, quantity from public.return_items where shop_id = $1 and return_id = $2 order by created_at, id",
      [shopId, returnId],
    );
    return rows.map((r) => ({ orderItemId: r.order_item_id, quantity: num(r.quantity) }));
  },
  async insert(q, shopId, r) {
    const { rows } = await q.query<ReturnDb>(
      `insert into public.returns (shop_id, order_id, requested_by_type, reason_code, idempotency_key) values ($1, $2, $3, $4, $5) returning ${COLS}`,
      [shopId, r.orderId, r.requestedByType, r.reasonCode, r.idempotencyKey],
    );
    return toReturn(rows[0] as ReturnDb);
  },
  async insertItem(q, shopId, returnId, item) {
    await q.query(
      "insert into public.return_items (shop_id, return_id, order_item_id, quantity) values ($1, $2, $3, $4)",
      [shopId, returnId, item.orderItemId, item.quantity],
    );
  },
  async transition(q, shopId, id, w) {
    const { rows } = await q.query<ReturnDb>(
      `update public.returns set status = $5, status_reason = $6, outcome = $7, version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = $4
        returning ${COLS}`,
      [shopId, id, w.version, w.from, w.to, w.reason, w.outcome],
    );
    return rows[0] ? toReturn(rows[0]) : null;
  },
  async staleApproved(q, shopId, before, limit) {
    const { rows } = await q.query<ReturnDb>(
      `select ${COLS} from public.returns where shop_id = $1 and status = 'approved' and decided_at <= $2 order by decided_at, id limit $3 for update skip locked`,
      [shopId, before, limit],
    );
    return rows.map(toReturn);
  },
};
