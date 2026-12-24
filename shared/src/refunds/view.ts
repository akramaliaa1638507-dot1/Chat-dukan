import { REFUND_TRANSITIONS } from "./states.js";
import type { RefundStatus } from "./states.js";
import type { RefundResponse } from "./api.js";

/**
 * Phase 128: what the Refunds screen groups and offers, shared by the web and (phase 129) the phone. The buttons come from the state machine of phase 110 (docs/02 section 75),
 * never from a second table: a button exists only where a MERCHANT may make that move. Seeing refunds needs `payments.read`; every button needs `refunds.approve`. The menu and the
 * buttons are a convenience, never the protection: the server and the database check every move again.
 */
export const REFUND_FILTERS = ["waiting", "approved", "done", "closed"] as const;
export type RefundFilter = (typeof REFUND_FILTERS)[number];

/** The statuses of each filter chip. "approved" holds the ones in progress too. */
export const REFUND_FILTER_STATUSES: Record<RefundFilter, readonly RefundStatus[]> = {
  waiting: ["requested"],
  approved: ["approved", "processing"],
  done: ["completed"],
  closed: ["rejected", "failed"],
};
/** The value of the `status` query of `GET /refunds`. */
export const refundFilterQuery = (f: RefundFilter): string => REFUND_FILTER_STATUSES[f].join(",");

export type RefundAction = "approve" | "reject" | "complete" | "fail";
const ACTION_OF: Partial<Record<RefundStatus, RefundAction>> = {
  approved: "approve",
  rejected: "reject",
  completed: "complete",
  failed: "fail",
};

/** The moves a person with `refunds.approve` may make on this refund now, in the order of the table (approve, reject, complete, fail). */
export function refundActions(
  r: Pick<RefundResponse, "status" | "mode">,
  permissions: readonly string[],
): RefundAction[] {
  if (!permissions.includes("refunds.approve")) return [];
  const out: RefundAction[] = [];
  for (const t of REFUND_TRANSITIONS) {
    const a = ACTION_OF[t.to];
    if (
      t.from === r.status &&
      t.modes.includes(r.mode) &&
      t.actors.includes("merchant") &&
      a &&
      !out.includes(a)
    )
      out.push(a);
  }
  return out;
}

/** Reject and fail need a reason from the person (the server wants 1 to 500 characters). */
export const actionNeedsReason = (a: RefundAction): boolean => a === "reject" || a === "fail";
export function checkReason(text: string): { ok: true; reason: string } | { ok: false } {
  const reason = text.trim();
  return reason.length >= 1 && reason.length <= 500 ? { ok: true, reason } : { ok: false };
}
