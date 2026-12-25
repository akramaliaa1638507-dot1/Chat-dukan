import { writeAudit } from "../../audit/audit-log.js";
import type { CourierCredentials, Place } from "../../couriers/adapter.js";
import { canBook } from "../../couriers/booking-port.js";
import type { CourierRegistry } from "../../couriers/registry.js";
import type { TxRunner } from "../../db/pool.js";
import { RetryLaterError } from "../../jobs/errors.js";
import type { JobContext, OutboxHandler, OutboxHandlerEntry } from "../../jobs/registry.js";
import { backoffMs } from "../../logistics/recovery.js";
import type { RecoveryAction } from "../../logistics/recovery.js";
import { HttpError } from "../../problem.js";
import type { DeliveriesService } from "../deliveries/service.js";
import { COURIER_BOOK_EVENT, COURIER_DISPATCH_EVENT, COURIER_SETTLE_EVENT } from "./events.js";
import type { CourierBookingReads, JobFacts, ShipmentFacts } from "./reads.js";
import type { CourierBookingRepo } from "./repo.js";
import { createCourierBookingService } from "./service.js";

/**
 * The booking worker (phase 172). Each handler reads the job first and goes on from its state, so a repeated or interrupted event is
 * safe. Switching to another courier by itself is NOT built: the parcel weight needed to compare couriers is not stored, so the job
 * is held for a person.
 */
export interface CourierWorkerDeps {
  tx: TxRunner;
  repo: CourierBookingRepo;
  reads: CourierBookingReads;
  couriers: CourierRegistry;
  deliveries: Pick<DeliveriesService, "courierReport">;
  /** The decrypted text of one stored credential. Null when no secret keys are configured. */
  credentials: ((shopId: string, accountId: string) => Promise<string | null>) | null;
  timeoutMs?: number;
  now?: () => number;
}

/** A settle waits this long, so a `sent` attempt is old enough to be looked up (see STALE_SENT_MS in service.ts). */
const SETTLE_DELAY_MS = 130_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const retry = { maxAttempts: 8, baseSeconds: 30, capSeconds: 600 };

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

function place(source: Record<string, unknown>, keys: { country: string; line: string }, contact: { name: unknown; phone: unknown }): Place | null {
  const country = text(source[keys.country]);
  const line = [text(source[keys.line]), text(source["line2"])].filter(Boolean).join(", ");
  if (!country || country.length !== 2 || !text(source[keys.line])) return null;
  const city = text(source["city"]);
  const name = text(contact.name);
  const phone = text(contact.phone);
  return { country, line, ...(city ? { city } : {}), ...(name ? { contact_name: name } : {}), ...(phone ? { contact_phone: phone } : {}) };
}

/** The two places of a shipment, or the words that tell the merchant what is missing. */
export function placesOf(s: ShipmentFacts): { pickup: Place; dropoff: Place } | { missing: string } {
  const raw = s.config["pickup"];
  const from = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const pickup = place(from, { country: "country", line: "line" }, { name: from["contact_name"], phone: from["contact_phone"] });
  if (!pickup) return { missing: "the pickup address of the shop is not set for this courier" };
  const dropoff = place(s.address, { country: "country_code", line: "line1" }, { name: s.customer["name"], phone: s.customer["phone"] });
  if (!dropoff) return { missing: "the order has no delivery address" };
  return { pickup, dropoff };
}

export function parseCredentials(raw: string | null): CourierCredentials | null {
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v) || !Object.values(v).every((x) => typeof x === "string")) return null;
    return v as CourierCredentials;
  } catch {
    return null;
  }
}

export function courierBookingHandlers(deps: CourierWorkerDeps): OutboxHandlerEntry[] {
  const { tx, repo, reads, couriers } = deps;
  const now = deps.now ?? (() => Date.now());
  const service = createCourierBookingService({ tx, repo, couriers, now, ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}) });

  const idOf = (ctx: Parameters<OutboxHandler>[0], key: string): string | null => {
    const v = ctx.event.payload[key];
    return typeof v === "string" && UUID.test(v) ? v : null;
  };
  const jobFacts = (ctx: JobContext, jobId: string): Promise<JobFacts | null> => ctx.inTx((q) => reads.job(q, ctx.shopId, jobId));

  async function next(ctx: JobContext, eventType: string, jobId: string, delayMs: number): Promise<void> {
    await ctx.inTx(async (q) => {
      const job = await reads.job(q, ctx.shopId, jobId);
      if (!job) return;
      await ctx.outbox.enqueue(q, {
        shopId: ctx.shopId,
        eventType,
        idempotencyKey: `${eventType}:${jobId}:${job.attemptsMade}`,
        aggregateType: "delivery",
        aggregateId: job.deliveryId,
        payload: { job_id: jobId },
        availableAt: new Date(now() + delayMs),
      });
    });
  }

  /** Moves a queued job out of the way before any call: held for a person, or cancelled with its delivery. */
  async function stop(ctx: JobContext, jobId: string, status: "held" | "cancelled", holdReason?: string): Promise<void> {
    await ctx.inTx(async (q) => {
      const job = await repo.lockJob(q, ctx.shopId, jobId);
      if (job?.status !== "queued") return;
      await repo.setJob(q, ctx.shopId, jobId, status, holdReason ? { holdReason } : {});
    });
  }

  /** The job is booked: the delivery becomes `assigned`. Safe to repeat. */
  async function reportBooked(ctx: JobContext, jobId: string): Promise<void> {
    const job = await jobFacts(ctx, jobId);
    if (!job || job.status !== "booked") return;
    if (job.deliveryStatus === "cancelled") {
      // The courier holds a booking for goods that must not leave: a person has to cancel it there (the cancel call is a later phase).
      ctx.logger.error({ jobId, deliveryId: job.deliveryId }, "booked at the courier but the delivery is cancelled");
      await ctx.inTx((q) =>
        writeAudit(q, { shopId: ctx.shopId, actor: { type: "system" }, action: "courier.booked_after_cancel", entityType: "delivery", entityId: job.deliveryId, before: null, after: { job_id: jobId } }),
      );
      return;
    }
    if (job.deliveryStatus !== "requested") return;
    try {
      await deps.deliveries.courierReport(ctx.shopId, job.deliveryId, { to: "assigned" });
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) throw new RetryLaterError("the delivery changed meanwhile");
      throw err;
    }
  }

  async function follow(ctx: JobContext, jobId: string, action: RecoveryAction): Promise<void> {
    if (action === "mark_booked") return reportBooked(ctx, jobId);
    if (action === "lookup_booking") return next(ctx, COURIER_SETTLE_EVENT, jobId, SETTLE_DELAY_MS);
    if (action === "retry_same_provider_new_attempt") {
      const job = await jobFacts(ctx, jobId);
      return next(ctx, COURIER_BOOK_EVENT, jobId, backoffMs(job?.attemptsMade ?? 1));
    }
    // held or failed: a person decides.
  }

  async function credentialsOf(shopId: string, accountId: string | null): Promise<CourierCredentials | null> {
    if (accountId === null) return {};
    return deps.credentials ? parseCredentials(await deps.credentials(shopId, accountId)) : null;
  }

  const dispatch: OutboxHandler = async (ctx) => {
    const deliveryId = idOf(ctx, "delivery_id");
    if (!deliveryId) return;
    await ctx.inTx(async (q) => {
      const d = await reads.delivery(q, ctx.shopId, deliveryId);
      if (!d || d.method !== "courier" || d.status !== "requested" || !d.courierKey) return;
      const job = await repo.openJob(q, ctx.shopId, deliveryId, d.courierKey, d.maxAttempts);
      if (job.status !== "queued") return;
      // The job and its first booking event are stored together.
      await ctx.outbox.enqueue(q, {
        shopId: ctx.shopId,
        eventType: COURIER_BOOK_EVENT,
        idempotencyKey: `${COURIER_BOOK_EVENT}:${job.id}:${job.attemptsMade}`,
        aggregateType: "delivery",
        aggregateId: deliveryId,
        payload: { job_id: job.id },
      });
    });
  };

  const book: OutboxHandler = async (ctx) => {
    const jobId = idOf(ctx, "job_id");
    if (!jobId) return;
    const job = await jobFacts(ctx, jobId);
    if (!job) return;
    if (job.status === "booked") return reportBooked(ctx, jobId);
    // An earlier run of this event stopped during the call: ask the courier, never book again.
    if (job.status === "booking") return next(ctx, COURIER_SETTLE_EVENT, jobId, SETTLE_DELAY_MS);
    if (job.status !== "queued") return;
    if (job.deliveryStatus !== "requested") return stop(ctx, jobId, "cancelled");

    const adapter = couriers.get(job.courierKey);
    if (!adapter || !canBook(adapter)) return stop(ctx, jobId, "held", "booking with this courier is not available");
    const shipment = await ctx.inTx((q) => reads.shipment(q, ctx.shopId, job.deliveryId, job.courierKey));
    if (!shipment?.courierEnabled) return stop(ctx, jobId, "held", "this courier is not switched on for the shop");
    const places = placesOf(shipment);
    if ("missing" in places) return stop(ctx, jobId, "held", places.missing);
    const credentials = await credentialsOf(ctx.shopId, shipment.integrationAccountId);
    if (!credentials) return stop(ctx, jobId, "held", "the courier account is not connected");

    const result = await service.book({
      shopId: ctx.shopId,
      jobId,
      credentials,
      allowAlternative: false,
      hasAlternative: false,
      request: { ...places, cod_amount_minor: shipment.codAmountMinor ?? 0, currency: shipment.currency },
    });
    if (result.done) await follow(ctx, jobId, result.action);
  };

  const settle: OutboxHandler = async (ctx) => {
    const jobId = idOf(ctx, "job_id");
    if (!jobId) return;
    const job = await jobFacts(ctx, jobId);
    if (!job) return;
    if (job.status === "booked") return reportBooked(ctx, jobId);
    // Settled earlier, but the next booking event was not stored.
    if (job.status === "queued" && job.attemptsMade > 0) return next(ctx, COURIER_BOOK_EVENT, jobId, backoffMs(job.attemptsMade));
    if (job.status !== "booking") return;
    const shipment = await ctx.inTx((q) => reads.shipment(q, ctx.shopId, job.deliveryId, job.courierKey));
    // Without credentials the lookup fails, and a failed lookup holds the job.
    const credentials = (await credentialsOf(ctx.shopId, shipment?.integrationAccountId ?? null)) ?? {};
    const result = await service.settle({ shopId: ctx.shopId, jobId, credentials, allowAlternative: false, hasAlternative: false });
    if (!result.done) {
      if (result.reason === "too_early") throw new RetryLaterError("the booking call may still be running", 60);
      return;
    }
    await follow(ctx, jobId, result.action);
  };

  return [
    { eventType: COURIER_DISPATCH_EVENT, retry, handler: dispatch },
    { eventType: COURIER_BOOK_EVENT, retry, handler: book },
    { eventType: COURIER_SETTLE_EVENT, retry, handler: settle },
  ];
}
