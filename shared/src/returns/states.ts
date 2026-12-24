/**
 * Phase 110 (old name 38, part 1): the RETURN state machine (the customer sends an item back) and the return window, pure code. Source of truth for the
 * table is docs/02 section 75. A return is about the GOODS; money goes back only through a refund record (`shared/src/refunds`), which a merchant
 * approves on its own. Closing a return never moves money and never changes stock by itself: the service (phase 112) does that in its own steps.
 * The AI may open a request (the customer asked in the chat) and nothing else; a person decides.
 */
export const RETURN_STATUSES = ["requested", "approved", "rejected", "received", "closed"] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];

/** `merchant` and `ai` open a request; the `system` closes a return whose item never arrived within the time given. */
export const RETURN_ACTORS = ["merchant", "system", "ai"] as const;
export type ReturnActor = (typeof RETURN_ACTORS)[number];

/** How a closed return ended. Codes only. */
export const RETURN_OUTCOMES = [
  "refund_requested",
  "replacement_sent",
  "no_remedy",
  "item_never_sent",
] as const;
export type ReturnOutcome = (typeof RETURN_OUTCOMES)[number];

export interface ReturnTransition {
  from: ReturnStatus | null;
  to: ReturnStatus;
  actors: readonly ReturnActor[];
  rule: string;
}

export const RETURN_TRANSITIONS: readonly ReturnTransition[] = [
  { from: null, to: "requested", actors: ["merchant", "system", "ai"], rule: "opened" },
  { from: "requested", to: "approved", actors: ["merchant"], rule: "approved_by_merchant" },
  { from: "requested", to: "rejected", actors: ["merchant"], rule: "rejected_by_merchant" },
  { from: "approved", to: "received", actors: ["merchant"], rule: "item_received" },
  { from: "approved", to: "closed", actors: ["merchant", "system"], rule: "item_never_sent" },
  { from: "received", to: "closed", actors: ["merchant"], rule: "outcome_decided" },
];

/** "from>to" for every move, `-` for the opening. */
export const RETURN_TRANSITION_PAIRS: readonly string[] = RETURN_TRANSITIONS.map(
  (t) => `${t.from ?? "-"}>${t.to}`,
);

export const isReturnStatus = (v: unknown): v is ReturnStatus =>
  typeof v === "string" && (RETURN_STATUSES as readonly string[]).includes(v);
export const isReturnOutcome = (v: unknown): v is ReturnOutcome =>
  typeof v === "string" && (RETURN_OUTCOMES as readonly string[]).includes(v);
export const isFinalReturnStatus = (s: ReturnStatus): boolean => s === "rejected" || s === "closed";

export function allowedNextReturn(from: ReturnStatus): ReturnStatus[] {
  return RETURN_TRANSITIONS.filter((t) => t.from === from).map((t) => t.to);
}

export interface ReturnTransitionRequest {
  from: ReturnStatus | null;
  to: ReturnStatus;
  actor: ReturnActor;
  /** Opening only: the goods were delivered and the return window is still open (`returnWindowOpen`, decided by the backend). */
  windowOpen?: boolean | undefined;
  /** Closing from `received`: the outcome the merchant chose. Closing from `approved` is always `item_never_sent`. */
  outcome?: ReturnOutcome | undefined;
  reason?: string | undefined;
}

export type ReturnVerdict =
  | { ok: true; rule: string }
  | {
      ok: false;
      code: "invalid_transition" | "actor_not_allowed" | "guard_failed" | "reason_required";
      allowed: ReturnStatus[];
    };

/** Decides one move. Order: the pair is in the table; the actor may do it; the guards; a rejection needs a reason. Never throws. */
export function checkReturnTransition(req: ReturnTransitionRequest): ReturnVerdict {
  const allowed = req.from === null ? ["requested" as const] : allowedNextReturn(req.from);
  const t = RETURN_TRANSITIONS.find((x) => x.from === req.from && x.to === req.to);
  if (!t) return { ok: false, code: "invalid_transition", allowed };
  if (!t.actors.includes(req.actor)) return { ok: false, code: "actor_not_allowed", allowed };
  if (t.to === "requested" && req.windowOpen !== true)
    return { ok: false, code: "guard_failed", allowed };
  if (t.to === "closed") {
    if (t.from === "approved" && req.outcome !== "item_never_sent")
      return { ok: false, code: "guard_failed", allowed };
    if (t.from === "received" && (req.outcome === undefined || req.outcome === "item_never_sent"))
      return { ok: false, code: "guard_failed", allowed };
  }
  if (t.to === "rejected" && (req.reason === undefined || req.reason.trim().length === 0))
    return { ok: false, code: "reason_required", allowed };
  return { ok: true, rule: t.rule };
}

/**
 * Is the customer still inside the return window? The window starts when the order was DELIVERED (`deliveredAt`), `windowDays` is the merchant's
 * setting (a whole number of days, 0 means no returns). Never true for an order that was not delivered or a bad date.
 */
export function returnWindowOpen(deliveredAt: Date | null, now: Date, windowDays: number): boolean {
  if (deliveredAt === null || Number.isNaN(deliveredAt.getTime()) || Number.isNaN(now.getTime()))
    return false;
  if (!Number.isSafeInteger(windowDays) || windowDays <= 0) return false;
  const end = deliveredAt.getTime() + windowDays * 86_400_000;
  return now.getTime() >= deliveredAt.getTime() && now.getTime() <= end;
}
