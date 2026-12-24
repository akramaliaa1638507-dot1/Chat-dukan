import type { DeliveryFailureReason, DeliveryMethod, DeliveryStatus } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

/**
 * Phase 117: the storage of deliveries. Every function runs on the Queryable of an open transaction (row security on) and every statement names the shop.
 * A write carries the version and the status it expects; `null` means "the delivery was not in that state any more". Migration 49 repeats the rules.
 * This file never writes `orders` or `payments`: their services react to the events (phase 118).
 */
export interface DeliveryRow {
  id: string;
  orderId: string;
  method: DeliveryMethod;
  courierKey: string | null;
  assigneeUserId: string | null;
  status: DeliveryStatus;
  requestedByType: "merchant" | "system";
  currency: string;
  codAmountMinor: number | null;
  codCollectedMinor: number | null;
  codCollectedAt: string | null;
  codSettledAt: string | null;
  failureReasonCode: DeliveryFailureReason | null;
  statusReason: string | null;
  attempts: number;
  trackingNumber: string | null;
  version: number;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}
export interface DeliveryOrderFacts {
  status: string;
  currency: string;
  codDueMinor: number | null;
}
export interface NewDelivery {
  orderId: string;
  method: DeliveryMethod;
  courierKey: string | null;
  requestedByType: "merchant" | "system";
  currency: string;
  codAmountMinor: number | null;
  idempotencyKey: string;
}
export interface DeliveryMoveWrite {
  version: number;
  from: DeliveryStatus;
  to: DeliveryStatus;
  assigneeUserId?: string | null;
  failureReasonCode?: DeliveryFailureReason | null;
  statusReason?: string | null;
  codCollectedMinor?: number | null;
}
export interface DeliveryEventRow {
  fromStatus: DeliveryStatus | null;
  toStatus: DeliveryStatus;
  actorType: "user" | "system";
  actorId: string | null;
  reasonCode: string | null;
  reason: string | null;
  createdAt: string;
}

export interface DeliveriesRepo {
  /** The order's status, currency and cash due, through the definer function of migration 49. `null`: no such order in this shop. */
  orderFacts(q: Queryable, shopId: string, orderId: string): Promise<DeliveryOrderFacts | null>;
  /** The permissions of this member in this shop (`null`: not an active member). The same source the database trigger uses to tell a merchant from a rider. */
  permissions(q: Queryable, shopId: string, userId: string): Promise<string[] | null>;
  isActiveRider(q: Queryable, shopId: string, userId: string): Promise<boolean>;
  findByKey(q: Queryable, shopId: string, key: string): Promise<DeliveryRow | null>;
  activeForOrder(q: Queryable, shopId: string, orderId: string): Promise<DeliveryRow | null>;
  get(q: Queryable, shopId: string, id: string, lock: boolean): Promise<DeliveryRow | null>;
  listForOrder(q: Queryable, shopId: string, orderId: string): Promise<DeliveryRow[]>;
  /** What row security lets the caller see: a merchant all of the shop, a rider his own. */
  list(
    q: Queryable,
    shopId: string,
    o: { status?: DeliveryStatus | undefined; limit: number },
  ): Promise<DeliveryRow[]>;
  events(q: Queryable, shopId: string, deliveryId: string): Promise<DeliveryEventRow[]>;
  insert(q: Queryable, shopId: string, d: NewDelivery): Promise<DeliveryRow>;
  move(q: Queryable, shopId: string, id: string, w: DeliveryMoveWrite): Promise<DeliveryRow | null>;
  /** Records the collected cash once, while the delivery is `in_transit`. */
  recordCash(
    q: Queryable,
    shopId: string,
    id: string,
    w: { version: number; collectedMinor: number },
  ): Promise<DeliveryRow | null>;
  /** The merchant's settlement of the cash, once, for a delivered delivery. */
  settle(
    q: Queryable,
    shopId: string,
    id: string,
    w: { version: number },
  ): Promise<DeliveryRow | null>;
}

const numOrNull = (v: string | number | null): number | null => (v === null ? null : Number(v));
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
interface DeliveryDb {
  id: string;
  order_id: string;
  method: DeliveryMethod;
  courier_key: string | null;
  assignee_user_id: string | null;
  status: DeliveryStatus;
  requested_by_type: "merchant" | "system";
  currency: string;
  cod_amount_minor: string | number | null;
  cod_collected_minor: string | number | null;
  cod_collected_at: Date | string | null;
  cod_settled_at: Date | string | null;
  failure_reason_code: DeliveryFailureReason | null;
  status_reason: string | null;
  attempts: number;
  tracking_number: string | null;
  version: number;
  idempotency_key: string;
  created_at: Date | string;
  updated_at: Date | string;
}
const COLS =
  "id, order_id, method, courier_key, assignee_user_id, status, requested_by_type, currency, cod_amount_minor, cod_collected_minor, cod_collected_at, cod_settled_at, failure_reason_code, status_reason, attempts, tracking_number, version, idempotency_key, created_at, updated_at";
const toRow = (r: DeliveryDb): DeliveryRow => ({
  id: r.id,
  orderId: r.order_id,
  method: r.method,
  courierKey: r.courier_key,
  assigneeUserId: r.assignee_user_id,
  status: r.status,
  requestedByType: r.requested_by_type,
  currency: r.currency,
  codAmountMinor: numOrNull(r.cod_amount_minor),
  codCollectedMinor: numOrNull(r.cod_collected_minor),
  codCollectedAt: isoOrNull(r.cod_collected_at),
  codSettledAt: isoOrNull(r.cod_settled_at),
  failureReasonCode: r.failure_reason_code,
  statusReason: r.status_reason,
  attempts: r.attempts,
  trackingNumber: r.tracking_number,
  version: r.version,
  idempotencyKey: r.idempotency_key,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const pgDeliveriesRepo: DeliveriesRepo = {
  async orderFacts(q, shopId, orderId) {
    const { rows } = await q.query<{
      status: string;
      currency: string;
      cod_due_minor: string | number | null;
    }>("select status, currency, cod_due_minor from private.delivery_order_facts($1, $2)", [
      shopId,
      orderId,
    ]);
    const r = rows[0];
    return r
      ? { status: r.status, currency: r.currency, codDueMinor: numOrNull(r.cod_due_minor) }
      : null;
  },
  async permissions(q, shopId, userId) {
    const { rows } = await q.query<{ p: string[] | null }>(
      "select private.member_permissions($1, $2) as p",
      [shopId, userId],
    );
    return rows[0]?.p ?? null;
  },
  async isActiveRider(q, shopId, userId) {
    const { rows } = await q.query<{ ok: boolean }>(
      "select private.is_active_rider($1, $2) as ok",
      [shopId, userId],
    );
    return rows[0]?.ok === true;
  },
  async findByKey(q, shopId, key) {
    const { rows } = await q.query<DeliveryDb>(
      `select ${COLS} from public.deliveries where shop_id = $1 and idempotency_key = $2`,
      [shopId, key],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async activeForOrder(q, shopId, orderId) {
    const { rows } = await q.query<DeliveryDb>(
      `select ${COLS} from public.deliveries where shop_id = $1 and order_id = $2 and status in ('requested', 'assigned', 'picked_up', 'in_transit')`,
      [shopId, orderId],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async get(q, shopId, id, lock) {
    const { rows } = await q.query<DeliveryDb>(
      `select ${COLS} from public.deliveries where shop_id = $1 and id = $2${lock ? " for update" : ""}`,
      [shopId, id],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async listForOrder(q, shopId, orderId) {
    const { rows } = await q.query<DeliveryDb>(
      `select ${COLS} from public.deliveries where shop_id = $1 and order_id = $2 order by created_at, id`,
      [shopId, orderId],
    );
    return rows.map(toRow);
  },
  async list(q, shopId, o) {
    const { rows } = await q.query<DeliveryDb>(
      `select ${COLS} from public.deliveries where shop_id = $1 and ($2::text is null or status = $2) order by created_at desc, id limit $3`,
      [shopId, o.status ?? null, o.limit],
    );
    return rows.map(toRow);
  },
  async events(q, shopId, deliveryId) {
    const { rows } = await q.query<{
      from_status: DeliveryStatus | null;
      to_status: DeliveryStatus;
      actor_type: "user" | "system";
      actor_id: string | null;
      reason_code: string | null;
      reason: string | null;
      created_at: Date | string;
    }>(
      "select from_status, to_status, actor_type, actor_id, reason_code, reason, created_at from public.delivery_events where shop_id = $1 and delivery_id = $2 order by created_at, id",
      [shopId, deliveryId],
    );
    return rows.map((r) => ({
      fromStatus: r.from_status,
      toStatus: r.to_status,
      actorType: r.actor_type,
      actorId: r.actor_id,
      reasonCode: r.reason_code,
      reason: r.reason,
      createdAt: iso(r.created_at),
    }));
  },
  async insert(q, shopId, d) {
    const { rows } = await q.query<DeliveryDb>(
      `insert into public.deliveries (shop_id, order_id, method, courier_key, requested_by_type, currency, cod_amount_minor, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning ${COLS}`,
      [
        shopId,
        d.orderId,
        d.method,
        d.courierKey,
        d.requestedByType,
        d.currency,
        d.codAmountMinor,
        d.idempotencyKey,
      ],
    );
    return toRow(rows[0] as DeliveryDb);
  },
  async move(q, shopId, id, w) {
    // Only the columns a move may change; the trigger checks the rest. A column left out of `w` keeps its value.
    const { rows } = await q.query<DeliveryDb>(
      `update public.deliveries set status = $5,
          assignee_user_id = case when $6::boolean then $7::uuid else assignee_user_id end,
          failure_reason_code = case when $8::boolean then $9::text else failure_reason_code end,
          status_reason = case when $10::boolean then $11::text else status_reason end,
          cod_collected_minor = case when $12::boolean then $13::bigint else cod_collected_minor end,
          version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = $4
        returning ${COLS}`,
      [
        shopId,
        id,
        w.version,
        w.from,
        w.to,
        w.assigneeUserId !== undefined,
        w.assigneeUserId ?? null,
        w.failureReasonCode !== undefined,
        w.failureReasonCode ?? null,
        w.statusReason !== undefined,
        w.statusReason ?? null,
        w.codCollectedMinor !== undefined,
        w.codCollectedMinor ?? null,
      ],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async recordCash(q, shopId, id, w) {
    const { rows } = await q.query<DeliveryDb>(
      `update public.deliveries set cod_collected_minor = $4, version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = 'in_transit' and cod_collected_minor is null
        returning ${COLS}`,
      [shopId, id, w.version, w.collectedMinor],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
  async settle(q, shopId, id, w) {
    const { rows } = await q.query<DeliveryDb>(
      `update public.deliveries set cod_settled_at = now(), version = version + 1
        where shop_id = $1 and id = $2 and version = $3 and status = 'delivered' and cod_settled_at is null
        returning ${COLS}`,
      [shopId, id, w.version],
    );
    return rows[0] ? toRow(rows[0]) : null;
  },
};
