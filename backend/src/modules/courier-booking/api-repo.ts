import type { Queryable } from "../../db/pool.js";
import type { JobStatus } from "./repo.js";

/** Reads of the API role, and the courier settings a person writes (phase 174). Every statement is limited to one shop. */
export interface CourierJobView {
  id: string;
  deliveryId: string;
  orderId: string;
  codAmountMinor: number | null;
  currency: string;
  cashDue: boolean;
  courierKey: string;
  status: JobStatus;
  holdReason: string | null;
  bookingRef: string | null;
  attemptsMade: number;
  bookingUnknown: boolean;
  courierDelivered: boolean;
  createdAt: string;
}

export interface CourierSettingsView {
  courierKey: string;
  name: string;
  available: boolean;
  enabled: boolean;
  priority: number;
  connectionStatus: string;
  pickup: Record<string, unknown> | null;
}

export interface DeliveryExceptionView { orderNumber: number;
  id: string;
  deliveryId: string;
  orderId: string;
  kind: string;
  detectedAt: string;
}

export interface CourierApiRepo {
  exceptions(q: Queryable, shopId: string): Promise<DeliveryExceptionView[]>;
  jobs(q: Queryable, shopId: string, jobId: string | null): Promise<CourierJobView[]>;
  delivery(q: Queryable, shopId: string, deliveryId: string): Promise<{ method: string; status: string; cashDue: boolean; liveJob: boolean } | null>;
  settings(q: Queryable, shopId: string): Promise<CourierSettingsView[]>;
  saveSettings(q: Queryable, shopId: string, userId: string, courierKey: string, s: { enabled: boolean; priority: number; pickup: Record<string, unknown> }): Promise<void>;
}

export const pgCourierApiRepo: CourierApiRepo = {
  async exceptions(q, shopId) {
    const { rows } = await q.query<{ id: string; delivery_id: string; order_id: string; order_number: string | number; kind: string; detected_at: Date | string }>(
      `select x.id, x.delivery_id, d.order_id, o.order_number, x.kind, x.detected_at
         from public.delivery_exceptions x join public.deliveries d on d.shop_id = x.shop_id and d.id = x.delivery_id
         join public.orders o on o.shop_id = d.shop_id and o.id = d.order_id
        where x.shop_id = $1 and x.status = 'open' order by x.detected_at desc limit 100`,
      [shopId],
    );
    return rows.map((r) => ({ id: r.id, deliveryId: r.delivery_id, orderId: r.order_id, orderNumber: Number(r.order_number), kind: r.kind, detectedAt: new Date(r.detected_at).toISOString() }));
  },
  async jobs(q, shopId, jobId) {
    const { rows } = await q.query<{
      id: string; delivery_id: string; courier_key: string; status: JobStatus; hold_reason: string | null; booking_ref: string | null;
      order_id: string; cod_amount_minor: string | number | null; currency: string; cash_due: boolean;
      attempts_made: number; booking_unknown: boolean; courier_delivered: boolean; created_at: Date | string;
    }>(
      `select j.id, j.delivery_id, j.courier_key, j.status, j.hold_reason, j.booking_ref, j.attempts_made, j.created_at,
              d.order_id, d.cod_amount_minor, d.currency, (d.cod_amount_minor is not null and d.cod_collected_minor is null) as cash_due,
              exists (select 1 from public.booking_attempts a where a.shop_id = j.shop_id and a.job_id = j.id and a.status in ('sent', 'uncertain')) as booking_unknown,
              exists (select 1 from public.tracking_events t where t.shop_id = j.shop_id and t.job_id = j.id and t.mapped_status = 'delivered') as courier_delivered
         from public.delivery_jobs j join public.deliveries d on d.shop_id = j.shop_id and d.id = j.delivery_id
        where j.shop_id = $1 and ($2::uuid is null or j.id = $2)
        order by j.created_at desc limit 100`,
      [shopId, jobId],
    );
    return rows.map((r) => ({
      id: r.id, deliveryId: r.delivery_id, orderId: r.order_id, codAmountMinor: r.cod_amount_minor === null ? null : Number(r.cod_amount_minor), currency: r.currency, cashDue: r.cash_due, courierKey: r.courier_key, status: r.status, holdReason: r.hold_reason, bookingRef: r.booking_ref,
      attemptsMade: r.attempts_made, bookingUnknown: r.booking_unknown, courierDelivered: r.courier_delivered, createdAt: new Date(r.created_at).toISOString(),
    }));
  },
  async delivery(q, shopId, deliveryId) {
    const { rows } = await q.query<{ method: string; status: string; cash_due: boolean; live_job: boolean }>(
      `select d.method, d.status, (d.cod_amount_minor is not null and d.cod_collected_minor is null) as cash_due,
              exists (select 1 from public.delivery_jobs j where j.shop_id = d.shop_id and j.delivery_id = d.id and j.status in ('queued', 'booking', 'booked', 'held')) as live_job
         from public.deliveries d where d.shop_id = $1 and d.id = $2`,
      [shopId, deliveryId],
    );
    const r = rows[0];
    return r ? { method: r.method, status: r.status, cashDue: r.cash_due, liveJob: r.live_job } : null;
  },
  async settings(q, shopId) {
    // Every courier we could call, with the shop's settings where it has any.
    const { rows } = await q.query<{ courier_key: string; name: string; status: string; enabled: boolean | null; priority: number | null; connection_status: string | null; config: Record<string, unknown> | null }>(
      `select k.key as courier_key, k.name, k.status, s.enabled, s.priority, s.connection_status, s.config
         from public.couriers k left join public.shop_courier_settings s on s.shop_id = $1 and s.courier_key = k.key
        where k.kind in ('api', 'webhook_only')
        order by s.priority nulls last, k.key`,
      [shopId],
    );
    return rows.map((r) => ({
      courierKey: r.courier_key, name: r.name, available: r.status === "available", enabled: r.enabled === true, priority: r.priority ?? 100,
      connectionStatus: r.connection_status ?? "not_connected",
      pickup: typeof r.config?.["pickup"] === "object" ? (r.config["pickup"] as Record<string, unknown> | null) : null,
    }));
  },
  async saveSettings(q, shopId, userId, courierKey, s) {
    // Other keys of `config` are kept.
    await q.query(
      `insert into public.shop_courier_settings as c (shop_id, courier_key, enabled, priority, config, created_by, updated_by)
       values ($1, $2, $3, $4, $5::jsonb, $6, $6)
       on conflict (shop_id, courier_key) do update set enabled = excluded.enabled, priority = excluded.priority, config = c.config || excluded.config, updated_by = excluded.updated_by`,
      [shopId, courierKey, s.enabled, s.priority, JSON.stringify({ pickup: s.pickup }), userId],
    );
  },
};
