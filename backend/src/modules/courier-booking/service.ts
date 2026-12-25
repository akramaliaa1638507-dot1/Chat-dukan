import type { CourierCredentials, ShipmentRequest } from "../../couriers/adapter.js";
import { BookingRefused, canBook } from "../../couriers/booking-port.js";
import type { CourierRegistry } from "../../couriers/registry.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { decideAfterBooking, decideAfterLookup } from "../../logistics/recovery.js";
import type { BookingOutcome, LookupResult, RecoveryContext, RecoveryDecision } from "../../logistics/recovery.js";
import type { CourierBookingRepo, Job } from "./repo.js";

/**
 * Courier booking (phase 171). ONE call to the courier per `book`, never inside a database transaction. The rules are those of
 * `logistics/recovery.ts`: a timeout is not a failure, and nothing is booked again while the earlier outcome is unknown.
 * One difference: "retry with the same reference" is not possible with the tables of migration 65 (an uncertain attempt blocks a
 * new one), so a courier with idempotent booking but no lookup is held for a person.
 */
type BookingResult =
  | { done: false; reason: "not_queued" | "no_adapter" | "nothing_to_settle" | "too_early" }
  | { done: true; action: RecoveryDecision["action"] };

interface Alternatives {
  allowAlternative: boolean;
  hasAlternative: boolean;
}

interface CallInput extends Alternatives {
  shopId: string;
  jobId: string;
  credentials: CourierCredentials;
}

/** A sent attempt younger than this may still be waiting for its answer in another process. */
const STALE_SENT_MS = 120_000;

const withTimeout = <T>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("courier timeout")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

const usableId = (id: unknown): id is string => typeof id === "string" && id.length >= 1 && id.length <= 120;

export function createCourierBookingService(deps: { tx: TxRunner; repo: CourierBookingRepo; couriers: CourierRegistry; timeoutMs?: number; now?: () => number }) {
  const { tx, repo, couriers } = deps;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const now = deps.now ?? (() => Date.now());

  const contextOf = (job: Job, attemptsMade: number, input: Alternatives): RecoveryContext => {
    const a = couriers.get(job.courierKey);
    return {
      attemptsMade,
      maxAttempts: job.maxAttempts,
      supportsBookingLookup: a?.capabilities.has("booking_lookup") ?? false,
      supportsIdempotencyKey: false,
      allowAlternative: input.allowAlternative,
      hasAlternative: input.hasAlternative,
    };
  };

  /** Writes the job side of a decision whose attempt has already been settled or left open. */
  async function applyToJob(q: Queryable, shopId: string, jobId: string, decision: RecoveryDecision, bookingId?: string): Promise<void> {
    switch (decision.action) {
      case "mark_booked":
        return repo.setJob(q, shopId, jobId, "booked", { bookingRef: bookingId as string });
      case "lookup_booking":
        return; // the job stays `booking` until the lookup
      case "retry_same_provider_new_attempt":
        return repo.setJob(q, shopId, jobId, "queued");
      case "switch_provider":
        return repo.setJob(q, shopId, jobId, "failed");
      default:
        return repo.setJob(q, shopId, jobId, "held", { holdReason: decision.note.slice(0, 300) });
    }
  }

  return {
    openJob(shopId: string, deliveryId: string, courierKey: string, maxAttempts = 2): Promise<Job> {
      return tx.inJobTx(shopId, (q) => repo.openJob(q, shopId, deliveryId, courierKey, maxAttempts));
    },

    async book(input: CallInput & { request: Omit<ShipmentRequest, "shipment_id" | "shop_id"> }): Promise<BookingResult> {
      const { shopId, jobId } = input;
      const started = await tx.inJobTx(shopId, async (q) => {
        const job = await repo.lockJob(q, shopId, jobId);
        if (!job || job.status !== "queued") return { ok: false as const, reason: "not_queued" as const };
        const adapter = couriers.get(job.courierKey);
        if (!adapter || !canBook(adapter)) return { ok: false as const, reason: "no_adapter" as const };
        const attemptNo = job.attemptsMade + 1;
        const reference = `${job.id}-${attemptNo}`;
        await repo.setJob(q, shopId, jobId, "booking");
        const attemptId = await repo.addAttempt(q, shopId, job, attemptNo, reference);
        // Stored as sent BEFORE the call: if this process dies, the attempt reads as "may exist".
        await repo.moveAttempt(q, shopId, attemptId, "sent");
        return { ok: true as const, job, adapter, attemptNo, attemptId, reference };
      });
      if (!started.ok) return { done: false, reason: started.reason };

      let outcome: BookingOutcome = "uncertain";
      let bookingId: string | undefined;
      let errorCode: string | undefined;
      try {
        const res = await withTimeout(started.adapter.createShipment({ ...input.request, shipment_id: started.reference, shop_id: shopId }, input.credentials), timeoutMs);
        if (usableId(res.external_id)) {
          outcome = "confirmed";
          bookingId = res.external_id;
        }
      } catch (err) {
        if (err instanceof BookingRefused) {
          outcome = err.retryable ? "not_accepted_retryable" : "not_accepted_final";
          errorCode = /^[a-z0-9_]{1,60}$/.test(err.code) ? err.code : "refused";
        }
      }

      const decision = decideAfterBooking(outcome, contextOf(started.job, started.attemptNo, input));
      await tx.inJobTx(shopId, async (q) => {
        await repo.lockJob(q, shopId, jobId);
        // Another process may have settled this attempt while we waited (see `settle`).
        const open = await repo.openAttempt(q, shopId, jobId);
        if (!open || open.id !== started.attemptId || open.status !== "sent") return;
        const status = outcome === "confirmed" ? "confirmed" : outcome === "uncertain" ? "uncertain" : "failed";
        await repo.moveAttempt(q, shopId, started.attemptId, status, { ...(bookingId ? { bookingId } : {}), ...(errorCode ? { errorCode } : {}), note: decision.note });
        await applyToJob(q, shopId, jobId, decision, bookingId);
      });
      return { done: true, action: decision.action };
    },

    /** Asks the courier about an attempt whose outcome is unknown. Never books. */
    async settle(input: CallInput): Promise<BookingResult> {
      const { shopId, jobId } = input;
      const found = await tx.inJobTx(shopId, async (q) => {
        const job = await repo.lockJob(q, shopId, jobId);
        if (!job || job.status !== "booking") return { ok: false as const, reason: "nothing_to_settle" as const };
        const open = await repo.openAttempt(q, shopId, jobId);
        if (!open || open.status === "pending") return { ok: false as const, reason: "nothing_to_settle" as const };
        if (open.status === "sent") {
          if (open.sentAt && now() - open.sentAt.getTime() < Math.max(STALE_SENT_MS, timeoutMs * 2)) return { ok: false as const, reason: "too_early" as const };
          await repo.moveAttempt(q, shopId, open.id, "uncertain");
        }
        return { ok: true as const, job, attempt: open };
      });
      if (!found.ok) return { done: false, reason: found.reason };

      const adapter = couriers.get(found.job.courierKey);
      let result: LookupResult = { kind: "failed" };
      if (adapter?.capabilities.has("booking_lookup") && adapter.findShipmentByReference) {
        try {
          const res = await withTimeout(adapter.findShipmentByReference(found.attempt.ourReference, input.credentials), timeoutMs);
          if (!res.found) result = { kind: "not_found" };
          else if (usableId(res.external_id)) result = { kind: "found", externalId: res.external_id };
        } catch {
          result = { kind: "failed" };
        }
      }

      const decision = decideAfterLookup(result, contextOf(found.job, found.job.attemptsMade, input));
      await tx.inJobTx(shopId, async (q) => {
        const job = await repo.lockJob(q, shopId, jobId);
        const open = await repo.openAttempt(q, shopId, jobId);
        if (!job || job.status !== "booking" || !open || open.id !== found.attempt.id || open.status !== "uncertain") return;
        const bookingId = result.kind === "found" ? result.externalId : undefined;
        // A failed lookup leaves the attempt open: nothing can be booked again for this job by the system.
        if (result.kind !== "failed") {
          await repo.moveAttempt(q, shopId, open.id, result.kind === "found" ? "reconciled_found" : "reconciled_not_found", { ...(bookingId ? { bookingId } : {}), note: decision.note });
        }
        await applyToJob(q, shopId, jobId, decision, bookingId);
      });
      return { done: true, action: decision.action };
    },
  };
}
