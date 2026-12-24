import { isPaidStatus } from "../payments/states.js";
import type { PaymentMethod, PaymentStatus } from "../payments/states.js";
import { refundOutcome } from "../payments/checks.js";

/**
 * Phase 110 (old name 38, part 1): the REFUND STATE MACHINE and the refund amount rules, pure code. Source of truth for the table is docs/02 section 75;
 * a contract test (`states.contract.test.ts`) fails when this table and that document disagree. Nothing here touches a database, a clock or the network.
 * The tables and the trigger that repeat it come in phase 111, the service in phase 112, the routes in phase 113.
 *
 * The rules that matter most: (1) ONLY a merchant (a person) approves a refund; the AI may open a request and nothing else, and ChatDukan never moves
 * money itself; (2) a refund never exceeds what is left of the payment, counting every refund that is approved, in progress or done; (3) a rejected,
 * completed or failed refund is final, a new try is a NEW refund record; (4) money returned outside the system (cash, a wallet, a bank) is RECORDED by the
 * merchant, it is not executed by us.
 */
export const REFUND_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "processing",
  "completed",
  "failed",
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/** `requested_by_type` of docs/01: who opened the record. The AI may only ever be a requester. */
export const REFUND_REQUESTERS = ["merchant", "ai", "system"] as const;
export type RefundRequester = (typeof REFUND_REQUESTERS)[number];

/** Who makes a move. The opening is made by the requester; every later move is the merchant's or the system's, never the AI's. */
export const REFUND_ACTORS = ["merchant", "system", "ai"] as const;
export type RefundActor = (typeof REFUND_ACTORS)[number];

/** `manual`: the merchant gives the money back outside ChatDukan and records it. `gateway`: the provider is asked to refund (only when its adapter can). */
export const REFUND_MODES = ["manual", "gateway"] as const;
export type RefundMode = (typeof REFUND_MODES)[number];

/** Reason codes only. A free text note, if any, is a separate field and is never a reason. */
export const REFUND_REASONS = [
  "customer_returned_item",
  "item_damaged",
  "wrong_item",
  "item_not_delivered",
  "order_cancelled_after_payment",
  "paid_twice",
  "overpaid",
  "price_dispute",
  "goodwill",
  "other",
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export interface RefundTransition {
  /** `null` is the opening of a refund record. */
  from: RefundStatus | null;
  to: RefundStatus;
  modes: readonly RefundMode[];
  actors: readonly RefundActor[];
  rule: string;
}

const BOTH_MODES: readonly RefundMode[] = REFUND_MODES;
const MERCHANT: readonly RefundActor[] = ["merchant"];
const SYSTEM: readonly RefundActor[] = ["system"];

export const REFUND_TRANSITIONS: readonly RefundTransition[] = [
  {
    from: null,
    to: "requested",
    modes: BOTH_MODES,
    actors: ["merchant", "system", "ai"],
    rule: "opened",
  },
  {
    from: "requested",
    to: "approved",
    modes: BOTH_MODES,
    actors: MERCHANT,
    rule: "approved_by_merchant",
  },
  {
    from: "requested",
    to: "rejected",
    modes: BOTH_MODES,
    actors: MERCHANT,
    rule: "rejected_by_merchant",
  },
  {
    from: "approved",
    to: "completed",
    modes: ["manual"],
    actors: MERCHANT,
    rule: "money_returned_recorded",
  },
  {
    from: "approved",
    to: "processing",
    modes: ["gateway"],
    actors: SYSTEM,
    rule: "sent_to_provider",
  },
  {
    from: "approved",
    to: "failed",
    modes: BOTH_MODES,
    actors: ["merchant", "system"],
    rule: "could_not_refund",
  },
  {
    from: "processing",
    to: "completed",
    modes: ["gateway"],
    actors: SYSTEM,
    rule: "provider_confirmed_refund",
  },
  {
    from: "processing",
    to: "failed",
    modes: ["gateway"],
    actors: SYSTEM,
    rule: "provider_refund_failed",
  },
];

/** "from>to" for every move, `-` for the opening. The text the database trigger of phase 111 will be compared with. */
export const REFUND_TRANSITION_PAIRS: readonly string[] = REFUND_TRANSITIONS.map(
  (t) => `${t.from ?? "-"}>${t.to}`,
);

export const isRefundStatus = (v: unknown): v is RefundStatus =>
  typeof v === "string" && (REFUND_STATUSES as readonly string[]).includes(v);
export const isRefundReason = (v: unknown): v is RefundReason =>
  typeof v === "string" && (REFUND_REASONS as readonly string[]).includes(v);
export const isFinalRefundStatus = (s: RefundStatus): boolean =>
  s === "rejected" || s === "completed" || s === "failed";
/** The refund promises or has returned money: it counts against what is left of the payment. A `requested` refund promises nothing yet. */
export const isCommittedRefundStatus = (s: RefundStatus): boolean =>
  s === "approved" || s === "processing" || s === "completed";
/** A refund that still waits for a person or for the provider. */
export const isOpenRefundStatus = (s: RefundStatus): boolean =>
  s === "requested" || s === "approved" || s === "processing";

/** The statuses a refund of this mode may move to from `from`. */
export function allowedNextRefund(from: RefundStatus, mode: RefundMode): RefundStatus[] {
  return REFUND_TRANSITIONS.filter((t) => t.from === from && t.modes.includes(mode)).map(
    (t) => t.to,
  );
}

/** A card payment link refunds through the provider only when its adapter can refund; everything else is recorded by the merchant. */
export const refundModeFor = (method: PaymentMethod, providerCanRefund: boolean): RefundMode =>
  method === "gateway_link" && providerCanRefund ? "gateway" : "manual";

export type RefundAmountCheck =
  | { ok: true; leftAfterMinor: number }
  | { ok: false; code: "payment_not_paid" | "bad_amount" | "exceeds_payment" };

/**
 * May a refund of `amountMinor` be opened or approved? `committedMinor` is the sum of the payment's refunds that are approved, in progress or completed
 * (a `requested` refund is not counted: an unanswered request, for example one made by the AI, must not lock the payment). The payment must be
 * `confirmed` or `partially_refunded`. Approval checks this AGAIN with the sum as it is then, so two requests cannot together exceed the payment.
 */
export function checkRefundAmount(
  paymentStatus: PaymentStatus,
  paymentMinor: number,
  committedMinor: number,
  amountMinor: number,
): RefundAmountCheck {
  if (!isPaidStatus(paymentStatus)) return { ok: false, code: "payment_not_paid" };
  const r = refundOutcome(paymentMinor, committedMinor, amountMinor);
  if (!r.ok) return { ok: false, code: r.code };
  return { ok: true, leftAfterMinor: paymentMinor - r.totalRefundedMinor };
}

/**
 * Proposal of docs/05 D12, NOT owner confirmed: at most this many refund requests of the AI may wait for a merchant, per shop, per day. The service of
 * phase 112 reads it; the owner may change the number.
 */
export const AI_REFUND_REQUESTS_PER_SHOP_PER_DAY = 10;
export const aiRefundRequestAllowed = (aiRequestsToday: number): boolean =>
  Number.isSafeInteger(aiRequestsToday) &&
  aiRequestsToday >= 0 &&
  aiRequestsToday < AI_REFUND_REQUESTS_PER_SHOP_PER_DAY;

export interface RefundTransitionRequest {
  from: RefundStatus | null;
  to: RefundStatus;
  actor: RefundActor;
  mode: RefundMode;
  /** Opening only: who the record says opened it. It must be the actor. */
  requestedBy?: RefundRequester | undefined;
  /** Facts the caller (the backend) has established. They are never taken from a customer or the AI. */
  facts?: {
    /** Opening and approval: `checkRefundAmount` said ok just now, with the sums as they are now. */
    amountFits?: boolean | undefined;
    /** Opening and approval: the reason is one of the codes of `REFUND_REASONS`. */
    reasonCodeValid?: boolean | undefined;
    /** Manual completion: the merchant stated that the money was given back outside ChatDukan. */
    moneyReturnedStated?: boolean | undefined;
    /** Gateway completion: our own call to the provider read the refund as done. */
    providerConfirmed?: boolean | undefined;
  };
  reason?: string | undefined;
}

export type RefundVerdict =
  | { ok: true; rule: string }
  | {
      ok: false;
      code:
        | "invalid_transition"
        | "mode_not_allowed"
        | "actor_not_allowed"
        | "guard_failed"
        | "reason_required";
      allowed: RefundStatus[];
    };

/**
 * Decides one move. Order of checks: the pair is in the table; the mode may use it; the actor may do it; the guards of the move (the facts the backend
 * established); a rejection or a failure needs a reason. Never throws. The AI is an actor only for the opening, and it never opens in the name of
 * someone else.
 */
export function checkRefundTransition(req: RefundTransitionRequest): RefundVerdict {
  const allowed =
    req.from === null ? ["requested" as const] : allowedNextRefund(req.from, req.mode);
  const pair = REFUND_TRANSITIONS.filter((x) => x.from === req.from && x.to === req.to);
  if (pair.length === 0) return { ok: false, code: "invalid_transition", allowed };
  const t = pair.find((x) => x.modes.includes(req.mode));
  if (!t) return { ok: false, code: "mode_not_allowed", allowed };
  if (!t.actors.includes(req.actor)) return { ok: false, code: "actor_not_allowed", allowed };
  const f = req.facts ?? {};
  if (t.to === "requested") {
    if (req.requestedBy !== req.actor) return { ok: false, code: "guard_failed", allowed };
    if (f.amountFits !== true || f.reasonCodeValid !== true)
      return { ok: false, code: "guard_failed", allowed };
  } else if (t.to === "approved") {
    if (f.amountFits !== true) return { ok: false, code: "guard_failed", allowed };
  } else if (t.to === "completed") {
    if (t.from === "approved" && f.moneyReturnedStated !== true)
      return { ok: false, code: "guard_failed", allowed };
    if (t.from === "processing" && f.providerConfirmed !== true)
      return { ok: false, code: "guard_failed", allowed };
  }
  if (
    (t.to === "rejected" || t.to === "failed") &&
    (req.reason === undefined || req.reason.trim().length === 0)
  )
    return { ok: false, code: "reason_required", allowed };
  return { ok: true, rule: t.rule };
}
