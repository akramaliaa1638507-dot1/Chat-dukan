/**
 * Which problems a delivery has (phase 177). Fixed rules on facts the backend already holds; no AI here. The thresholds are a first
 * choice, for the owner to confirm.
 */
export const EXCEPTION_KINDS = ["ambiguous_address", "unusual_delay", "repeated_failure", "conflicting_tracking", "complex_recovery"] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

export const DELAY_HOURS = 72;
export const REPEATED_FAILURES = 2;

export interface DeliveryFacts {
  status: string;
  /** The order has no city or no address line (never true for a pickup). */
  addressIncomplete: boolean;
  /** The last failure reason, when the delivery failed. */
  failureReason: string | null;
  failedTimes: number;
  /** The last change of the delivery or news from the courier. */
  lastNewsAt: Date;
  /** Courier statuses, oldest first by the courier's own time. */
  courierStatuses: readonly string[];
  /** A courier job waits for a person while a booking may exist. */
  bookingUnknown: boolean;
}

const FINAL = new Set(["delivered", "returned", "cancelled"]);
const MOVING = new Set(["assigned", "picked_up", "in_transit"]);
const END_OF_PARCEL = new Set(["delivered", "returned"]);

/** The courier first says the parcel is at its end, then says it is moving again. */
function goesBack(statuses: readonly string[]): boolean {
  const end = statuses.findIndex((s) => END_OF_PARCEL.has(s));
  return end >= 0 && statuses.slice(end + 1).some((s) => s === "picked_up" || s === "in_transit");
}

export function exceptionsOf(f: DeliveryFacts, now: Date): ExceptionKind[] {
  const out: ExceptionKind[] = [];
  const open = !FINAL.has(f.status);
  if (open && (f.addressIncomplete || f.failureReason === "address_not_found")) out.push("ambiguous_address");
  if (MOVING.has(f.status) && now.getTime() - f.lastNewsAt.getTime() > DELAY_HOURS * 3_600_000) out.push("unusual_delay");
  if (open && f.failedTimes >= REPEATED_FAILURES) out.push("repeated_failure");
  // "Delivered" by the courier on a delivery that is not delivered (for example cash not reported) is a conflict too.
  if (goesBack(f.courierStatuses) || (open && f.courierStatuses.includes("delivered"))) out.push("conflicting_tracking");
  if (open && f.bookingUnknown) out.push("complex_recovery");
  return out;
}
