import { writeAudit } from "../../audit/audit-log.js";
import { SHIPMENT_STATUSES } from "../../couriers/adapter.js";
import type { ShipmentStatus } from "../../couriers/adapter.js";
import type { CourierRegistry } from "../../couriers/registry.js";
import { takesWebhooks } from "../../couriers/webhook-provider.js";
import type { Queryable } from "../../db/pool.js";
import type { JobContext, WebhookEventHandler } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import type { DeliveriesService } from "../deliveries/service.js";
import type { JobStatus } from "./repo.js";

/**
 * Courier tracking (phase 173): stores each event once and moves the delivery. Only the delivery service moves a delivery, so late
 * and repeated events change nothing. Cash is never guessed: "delivered" without the collected amount, on a cash delivery, is only
 * written to the audit log.
 */
export interface TrackedJob {
  id: string;
  status: JobStatus;
  deliveryId: string;
  cashDue: boolean;
}

export interface TrackingEvent {
  eventId: string;
  externalId: string;
  status: ShipmentStatus;
  occurredAt: Date;
  collectedMinor: number | null;
}

/** What an event means for a delivery; null is kept for the record only. */
export const mappedStatus = (s: ShipmentStatus) => (s === "requested" || s === "assigned" ? null : s);

export interface TrackingRepo {
  jobByBooking(q: Queryable, shopId: string, courierKey: string, bookingRef: string): Promise<TrackedJob | null>;
  addEvent(q: Queryable, shopId: string, jobId: string, courierKey: string, e: TrackingEvent): Promise<void>;
  cancelJob(q: Queryable, shopId: string, jobId: string): Promise<void>;
}

export const pgTrackingRepo: TrackingRepo = {
  async jobByBooking(q, shopId, courierKey, bookingRef) {
    const { rows } = await q.query<{ id: string; status: JobStatus; delivery_id: string; cash_due: boolean }>(
      `select j.id, j.status, j.delivery_id, (d.cod_amount_minor is not null and d.cod_collected_minor is null) as cash_due
         from public.delivery_jobs j join public.deliveries d on d.shop_id = j.shop_id and d.id = j.delivery_id
        where j.shop_id = $1 and j.courier_key = $2 and j.booking_ref = $3`,
      [shopId, courierKey, bookingRef],
    );
    const r = rows[0];
    return r ? { id: r.id, status: r.status, deliveryId: r.delivery_id, cashDue: r.cash_due } : null;
  },
  async addEvent(q, shopId, jobId, courierKey, e) {
    await q.query(
      `insert into public.tracking_events (shop_id, job_id, courier_key, provider_event_id, provider_status, mapped_status, occurred_at)
       values ($1, $2, $3, $4, $5, $6, $7) on conflict (shop_id, courier_key, provider_event_id) do nothing`,
      [shopId, jobId, courierKey, e.eventId, e.status, mappedStatus(e.status), e.occurredAt],
    );
  },
  async cancelJob(q, shopId, jobId) {
    await q.query("update public.delivery_jobs set status = 'cancelled' where shop_id = $1 and id = $2 and status = 'booked'", [shopId, jobId]);
  },
};

const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length >= 1 && v.length <= max;

/** Reads the stored payload; a damaged entry is skipped. Oldest first. */
export function readEvents(payload: unknown): TrackingEvent[] {
  const list = (payload as { events?: unknown } | null)?.events;
  if (!Array.isArray(list)) return [];
  const out: TrackingEvent[] = [];
  for (const item of list) {
    const e = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const { event_id: eventId, external_id: externalId, status, occurred_at: at, collected_minor: cash } = e;
    const occurredAt = new Date(typeof at === "string" ? at : Number.NaN);
    if (!short(eventId, 120) || !short(externalId, 120) || !(SHIPMENT_STATUSES as readonly unknown[]).includes(status) || Number.isNaN(occurredAt.getTime())) continue;
    out.push({ eventId, externalId, status: status as ShipmentStatus, occurredAt, collectedMinor: typeof cash === "number" && Number.isSafeInteger(cash) && cash >= 0 ? cash : null });
  }
  return out.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
}

/** An event may come before the booking id is stored; after this many tries it is taken as a booking that is not ours. */
const UNKNOWN_BOOKING_TRIES = 5;

export interface TrackingDeps {
  repo: TrackingRepo;
  deliveries: Pick<DeliveriesService, "courierReport">;
}

export function createTrackingHandler(deps: TrackingDeps, courierKey: string): WebhookEventHandler {
  const audit = (ctx: JobContext, deliveryId: string, action: string, jobId: string) =>
    ctx.inTx((q) => writeAudit(q, { shopId: ctx.shopId, actor: { type: "system" }, action, entityType: "delivery", entityId: deliveryId, before: null, after: { job_id: jobId } }));

  return async (ctx) => {
    let unknown = 0;
    for (const e of readEvents(ctx.payload)) {
      const job = await ctx.inTx(async (q) => {
        const found = await deps.repo.jobByBooking(q, ctx.shopId, courierKey, e.externalId);
        if (found) await deps.repo.addEvent(q, ctx.shopId, found.id, courierKey, e);
        return found;
      });
      if (!job) {
        unknown += 1;
        continue;
      }
      const to = mappedStatus(e.status);
      if (to === null) continue;
      if (to === "cancelled") {
        // The delivery is not cancelled for the merchant: the job ends and a person decides what to do with the goods.
        if (job.status === "booked") {
          await ctx.inTx((q) => deps.repo.cancelJob(q, ctx.shopId, job.id));
          await audit(ctx, job.deliveryId, "courier.cancelled_by_courier", job.id);
        }
        continue;
      }
      if (to === "delivered" && job.cashDue && e.collectedMinor === null) {
        await audit(ctx, job.deliveryId, "courier.delivered_without_cash", job.id);
        continue;
      }
      try {
        await deps.deliveries.courierReport(ctx.shopId, job.deliveryId, { to, collectedMinor: to === "delivered" ? e.collectedMinor : null });
      } catch (err) {
        if (err instanceof HttpError && err.status === 422) {
          await audit(ctx, job.deliveryId, "courier.report_refused", job.id);
          continue;
        }
        // A conflict or a database error: the inbox tries the whole event again, which is safe.
        throw err;
      }
    }
    if (unknown === 0) return;
    if (ctx.event.attempts < UNKNOWN_BOOKING_TRIES) throw new Error("courier event for a booking that is not stored yet");
    ctx.logger.warn({ courierKey, unknown }, "courier events for unknown bookings were skipped");
  };
}

export function courierTrackingEntries(couriers: CourierRegistry, deps: TrackingDeps): { providerKey: string; handler: WebhookEventHandler }[] {
  return couriers.keys().flatMap((key) => {
    const a = couriers.get(key);
    return a && takesWebhooks(a) ? [{ providerKey: key, handler: createTrackingHandler(deps, key) }] : [];
  });
}
