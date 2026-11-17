/**
 * Booking recovery rules (phase 40A). Pure functions that say what to do after a booking call. They exist before the
 * booking tables so the table checks and the worker use ONE definition. The golden rule: a timeout is not a failure.
 * A provider may have accepted the booking and lost the answer, so the next step is to ASK (lookup), never to book again.
 */

/** What we know after one booking call. */
export type BookingOutcome =
  | "confirmed" // the provider accepted and told us its id
  | "not_accepted_retryable" // the provider definitely did NOT accept, and trying again can work (rate limit, busy)
  | "not_accepted_final" // the provider definitely did NOT accept, and trying again cannot work (not serviceable, invalid)
  | "uncertain"; // timeout, dropped connection, unreadable answer: the booking may exist

export type BookingAttemptStatus =
  | "pending"
  | "sent"
  | "confirmed"
  | "failed"
  | "uncertain"
  | "reconciled_found"
  | "reconciled_not_found";

const ATTEMPT_NEXT: Record<BookingAttemptStatus, readonly BookingAttemptStatus[]> = {
  pending: ["sent", "failed"],
  sent: ["confirmed", "failed", "uncertain"],
  uncertain: ["reconciled_found", "reconciled_not_found"],
  confirmed: [],
  failed: [],
  reconciled_found: [],
  reconciled_not_found: [],
};
export const canMoveAttempt = (from: BookingAttemptStatus, to: BookingAttemptStatus): boolean =>
  ATTEMPT_NEXT[from].includes(to);

export type RecoveryAction =
  | "mark_booked" // use the provider's id, done
  | "lookup_booking" // ask the provider whether our reference exists; do NOT book again
  | "retry_same_provider_same_reference" // safe only because the provider recognises our reference
  | "retry_same_provider_new_attempt" // the earlier attempt definitely did not exist
  | "switch_provider" // the earlier attempt definitely did not exist, an alternative is allowed and available
  | "hold_for_person"; // nothing safe left to do automatically

export interface RecoveryContext {
  /** Attempts already made for this delivery, including the one that just ended. */
  attemptsMade: number;
  maxAttempts: number;
  supportsBookingLookup: boolean;
  supportsIdempotencyKey: boolean;
  allowAlternative: boolean;
  hasAlternative: boolean;
}

export interface RecoveryDecision {
  action: RecoveryAction;
  /** Why, in words for the history and for the person who may have to step in. */
  note: string;
}

/**
 * After a booking call. Never returns `switch_provider` or `retry_same_provider_new_attempt` while the outcome is
 * uncertain: that is how a double booking happens. An uncertain outcome is first settled by a lookup (after which the
 * result is `afterLookup`), by an idempotent retry, or by a person.
 */
export function decideAfterBooking(
  outcome: BookingOutcome,
  ctx: RecoveryContext,
): RecoveryDecision {
  const canTryAgain = ctx.attemptsMade < ctx.maxAttempts;
  switch (outcome) {
    case "confirmed":
      return { action: "mark_booked", note: "provider confirmed" };
    case "uncertain":
      if (ctx.supportsBookingLookup)
        return {
          action: "lookup_booking",
          note: "outcome unknown: asking the provider before anything else",
        };
      if (ctx.supportsIdempotencyKey && canTryAgain)
        return {
          action: "retry_same_provider_same_reference",
          note: "outcome unknown: same reference, the provider will not book twice",
        };
      return {
        action: "hold_for_person",
        note: "outcome unknown and the provider cannot confirm: a person must check before any new booking",
      };
    case "not_accepted_retryable":
      if (canTryAgain)
        return { action: "retry_same_provider_new_attempt", note: "not accepted, retrying" };
      return ctx.allowAlternative && ctx.hasAlternative
        ? { action: "switch_provider", note: "retries used up, trying another provider" }
        : { action: "hold_for_person", note: "retries used up and no alternative is allowed" };
    case "not_accepted_final":
      return ctx.allowAlternative && ctx.hasAlternative
        ? {
            action: "switch_provider",
            note: "provider cannot take this delivery, trying another provider",
          }
        : {
            action: "hold_for_person",
            note: "provider cannot take this delivery and no alternative is allowed",
          };
  }
}

/** The result of asking the provider about an uncertain booking. A failed lookup stays uncertain. */
export type LookupResult =
  { kind: "found"; externalId: string } | { kind: "not_found" } | { kind: "failed" };

export function decideAfterLookup(result: LookupResult, ctx: RecoveryContext): RecoveryDecision {
  if (result.kind === "found")
    return { action: "mark_booked", note: "provider already had the booking" };
  if (result.kind === "failed")
    return {
      action: "hold_for_person",
      note: "could not confirm with the provider: not booking again automatically",
    };
  // The provider said, successfully, that it has no such booking: the earlier attempt did not exist.
  if (ctx.attemptsMade < ctx.maxAttempts)
    return {
      action: "retry_same_provider_new_attempt",
      note: "provider confirmed there is no booking, retrying",
    };
  return ctx.allowAlternative && ctx.hasAlternative
    ? {
        action: "switch_provider",
        note: "provider confirmed there is no booking, trying another provider",
      }
    : {
        action: "hold_for_person",
        note: "provider confirmed there is no booking and no attempt or alternative is left",
      };
}

/** Wait before attempt n (1 based): 2, 4, 8 ... seconds, at most 60. The caller adds jitter. */
export function backoffMs(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.max(1, attempt));
}

export interface QuoteForBooking {
  status: "valid" | "used" | "expired" | "superseded";
  expiresAt: Date;
}

/** A quote may be used once, before it expires, and only while it is the latest. Anything else needs a fresh quote. */
export function checkQuoteUsable(
  q: QuoteForBooking,
  now: Date,
): "usable" | "expired" | "used" | "superseded" {
  if (q.status === "used") return "used";
  if (q.status === "superseded") return "superseded";
  if (q.status === "expired" || q.expiresAt.getTime() <= now.getTime()) return "expired";
  return "usable";
}
