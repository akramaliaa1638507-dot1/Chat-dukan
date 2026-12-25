import { randomUUID } from "node:crypto";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { HttpError } from "../../problem.js";
import type { CourierApiRepo, CourierJobView, CourierSettingsView, DeliveryExceptionView } from "./api-repo.js";
import { COURIER_CANCEL_EVENT, COURIER_CASH_EVENT, COURIER_DISPATCH_EVENT, COURIER_RETRY_EVENT } from "./events.js";

/**
 * What a merchant may ask (phase 174). The API never writes a job: it checks, then stores an outbox event for the worker. So every
 * action answers "accepted", and the list shows the result. The worker checks the state again.
 */
export interface CourierApiService {
  list(userId: string, shopId: string): Promise<CourierJobView[]>;
  exceptions(userId: string, shopId: string): Promise<DeliveryExceptionView[]>;
  dispatch(userId: string, shopId: string, deliveryId: string, requestId?: string): Promise<void>;
  retry(userId: string, shopId: string, jobId: string, requestId?: string): Promise<void>;
  cancel(userId: string, shopId: string, jobId: string, confirmedWithCourier: boolean, requestId?: string): Promise<void>;
  recordCash(userId: string, shopId: string, jobId: string, collectedMinor: number, requestId?: string): Promise<void>;
  settings(userId: string, shopId: string): Promise<CourierSettingsView[]>;
  saveSettings(userId: string, shopId: string, courierKey: string, s: { enabled: boolean; priority: number; pickup: Record<string, unknown> }, requestId?: string): Promise<void>;
}

export const unavailableCourierApiService: CourierApiService = new Proxy({} as CourierApiService, {
  get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
});

const conflict = (code: string, message: string) => new HttpError(409, code, message);

export function createCourierApiService(deps: { tx: TxRunner; repo: CourierApiRepo; outbox: Outbox; courierKnown: (key: string) => boolean }): CourierApiService {
  const { tx, repo, outbox } = deps;

  async function record(q: Queryable, userId: string, shopId: string, action: string, entityType: string, entityId: string, after: Record<string, unknown>, requestId?: string) {
    await writeAudit(q, { shopId, actor: { type: "user", id: userId }, action, entityType, entityId, before: null, after, ...(requestId ? { requestId } : {}) });
  }

  /** Loads one job of the shop, checks it, then stores the event and the audit row in one transaction. */
  async function act(userId: string, shopId: string, jobId: string, eventType: string, check: (q: Queryable, job: CourierJobView) => Promise<void> | void, payload: Record<string, number> = {}, requestId?: string): Promise<void> {
    await tx.inShopTx(userId, shopId, async (q) => {
      const job = (await repo.jobs(q, shopId, jobId))[0];
      if (!job) throw new HttpError(404, "courier_job_not_found", "Courier job not found");
      await check(q, job);
      await outbox.enqueue(q, { shopId, eventType, idempotencyKey: `${eventType}:${jobId}:${randomUUID()}`, aggregateType: "delivery", aggregateId: job.deliveryId, payload: { job_id: jobId, ...payload } });
      await record(q, userId, shopId, eventType, "delivery", job.deliveryId, { job_id: jobId, ...payload }, requestId);
    });
  }

  return {
    exceptions: (userId, shopId) => tx.inShopTx(userId, shopId, (q) => repo.exceptions(q, shopId)),

    list: (userId, shopId) => tx.inShopTx(userId, shopId, (q) => repo.jobs(q, shopId, null)),

    dispatch: (userId, shopId, deliveryId, requestId) =>
      tx.inShopTx(userId, shopId, async (q) => {
        const d = await repo.delivery(q, shopId, deliveryId);
        if (!d) throw new HttpError(404, "delivery_not_found", "Delivery not found");
        if (d.method !== "courier") throw conflict("not_a_courier_delivery", "Only a courier delivery can be booked");
        if (d.status !== "requested") throw conflict("delivery_not_bookable", "This delivery can no longer be booked");
        if (d.liveJob) throw conflict("courier_job_exists", "This delivery already has a courier job");
        await outbox.enqueue(q, { shopId, eventType: COURIER_DISPATCH_EVENT, idempotencyKey: `${COURIER_DISPATCH_EVENT}:${deliveryId}:${randomUUID()}`, aggregateType: "delivery", aggregateId: deliveryId, payload: { delivery_id: deliveryId } });
        await record(q, userId, shopId, COURIER_DISPATCH_EVENT, "delivery", deliveryId, {}, requestId);
      }),

    retry: (userId, shopId, jobId, requestId) =>
      act(userId, shopId, jobId, COURIER_RETRY_EVENT, (_q, job) => {
        if (job.status !== "held") throw conflict("courier_job_not_held", "Only a job waiting for a person can be tried again");
        // An unknown outcome may be a real booking: trying again could book twice.
        if (job.bookingUnknown) throw conflict("booking_unknown", "Check with the courier first, then cancel this job");
      }, {}, requestId),

    cancel: (userId, shopId, jobId, confirmedWithCourier, requestId) =>
      act(userId, shopId, jobId, COURIER_CANCEL_EVENT, (_q, job) => {
        if (job.status !== "queued" && job.status !== "held" && job.status !== "booked") throw conflict("courier_job_not_cancellable", "This job cannot be cancelled now");
        if (job.status === "held" && job.bookingUnknown && !confirmedWithCourier) throw conflict("booking_unknown", "Check with the courier first, then confirm");
      }, {}, requestId),

    recordCash: (userId, shopId, jobId, collectedMinor, requestId) =>
      act(userId, shopId, jobId, COURIER_CASH_EVENT, async (q, job) => {
        const d = await repo.delivery(q, shopId, job.deliveryId);
        if (job.status !== "booked" || !job.courierDelivered || !d?.cashDue) throw conflict("courier_cash_not_due", "Cash is recorded only after the courier reports delivery");
      }, { collected_minor: collectedMinor }, requestId),

    settings: (userId, shopId) => tx.inShopTx(userId, shopId, (q) => repo.settings(q, shopId)),

    async saveSettings(userId, shopId, courierKey, s, requestId) {
      if (s.enabled && !deps.courierKnown(courierKey)) throw new HttpError(422, "courier_unknown", "This courier cannot be used");
      try {
        await tx.inShopTx(userId, shopId, async (q) => {
          await repo.saveSettings(q, shopId, userId, courierKey, s);
          // The pickup address and phone stay out of the audit log.
          await record(q, userId, shopId, "courier.settings_update", "courier_settings", courierKey, { enabled: s.enabled, priority: s.priority }, requestId);
        });
      } catch (err) {
        const code = (err as { code?: string } | null)?.code;
        if (code === "23503") throw new HttpError(404, "courier_unknown", "Unknown courier");
        if (code === "23514") throw new HttpError(422, "courier_unavailable", "This courier is not available yet");
        throw err;
      }
    },
  };
}
