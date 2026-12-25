import type { Queryable } from "../../db/pool.js";
import type { JobStatus } from "./repo.js";

/** What the booking worker reads (phase 172). Every statement is limited to one shop. */
export interface DeliveryFacts {
  method: string;
  status: string;
  courierKey: string | null;
  maxAttempts: number;
}

export interface JobFacts {
  status: JobStatus;
  deliveryId: string;
  courierKey: string;
  attemptsMade: number;
  deliveryStatus: string;
}

export interface ShipmentFacts {
  codAmountMinor: number | null;
  currency: string;
  /** `orders.shipping_address`: country_code, city, line1, line2; or `{ pickup: true }`. */
  address: Record<string, unknown>;
  customer: Record<string, unknown>;
  courierEnabled: boolean;
  integrationAccountId: string | null;
  /** `shop_courier_settings.config`; the worker reads `config.pickup`. */
  config: Record<string, unknown>;
}

export interface CourierBookingReads {
  delivery(q: Queryable, shopId: string, deliveryId: string): Promise<DeliveryFacts | null>;
  job(q: Queryable, shopId: string, jobId: string): Promise<JobFacts | null>;
  shipment(q: Queryable, shopId: string, deliveryId: string, courierKey: string): Promise<ShipmentFacts | null>;
  bookingRef(q: Queryable, shopId: string, jobId: string): Promise<string | null>;
}

export const pgCourierBookingReads: CourierBookingReads = {
  async delivery(q, shopId, deliveryId) {
    const { rows } = await q.query<{ method: string; status: string; courier_key: string | null; max_attempts: number | null }>(
      `select d.method, d.status, d.courier_key, p.max_booking_attempts as max_attempts
         from public.deliveries d left join public.shop_delivery_policies p on p.shop_id = d.shop_id
        where d.shop_id = $1 and d.id = $2`,
      [shopId, deliveryId],
    );
    const r = rows[0];
    if (!r) return null;
    // The job table takes 1 to 5.
    return { method: r.method, status: r.status, courierKey: r.courier_key, maxAttempts: Math.min(5, Math.max(1, r.max_attempts ?? 2)) };
  },
  async job(q, shopId, jobId) {
    const { rows } = await q.query<{ status: JobStatus; delivery_id: string; courier_key: string; attempts_made: number; delivery_status: string }>(
      `select j.status, j.delivery_id, j.courier_key, j.attempts_made, d.status as delivery_status
         from public.delivery_jobs j join public.deliveries d on d.shop_id = j.shop_id and d.id = j.delivery_id
        where j.shop_id = $1 and j.id = $2`,
      [shopId, jobId],
    );
    const r = rows[0];
    return r ? { status: r.status, deliveryId: r.delivery_id, courierKey: r.courier_key, attemptsMade: r.attempts_made, deliveryStatus: r.delivery_status } : null;
  },
  async bookingRef(q, shopId, jobId) {
    const { rows } = await q.query<{ booking_ref: string | null }>("select booking_ref from public.delivery_jobs where shop_id = $1 and id = $2", [shopId, jobId]);
    return rows[0]?.booking_ref ?? null;
  },
  async shipment(q, shopId, deliveryId, courierKey) {
    const { rows } = await q.query<{
      cod_amount_minor: string | number | null;
      currency: string;
      shipping_address: Record<string, unknown>;
      customer_snapshot: Record<string, unknown>;
      enabled: boolean | null;
      integration_account_id: string | null;
      config: Record<string, unknown> | null;
    }>(
      `select d.cod_amount_minor, d.currency, o.shipping_address, o.customer_snapshot, s.enabled, s.integration_account_id, s.config
         from public.deliveries d
         join public.orders o on o.shop_id = d.shop_id and o.id = d.order_id
         left join public.shop_courier_settings s on s.shop_id = d.shop_id and s.courier_key = $3
        where d.shop_id = $1 and d.id = $2`,
      [shopId, deliveryId, courierKey],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      codAmountMinor: r.cod_amount_minor === null ? null : Number(r.cod_amount_minor),
      currency: r.currency,
      address: r.shipping_address,
      customer: r.customer_snapshot,
      courierEnabled: r.enabled === true,
      integrationAccountId: r.integration_account_id,
      config: r.config ?? {},
    };
  },
};
