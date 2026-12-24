/**
 * Phase 103 (old name 36, part 1): the PAYMENT STATE MACHINE as pure code. Source of truth for the rules is docs/02 section 9; a contract test
 * (`states.contract.test.ts`) fails when this table and that document disagree. Nothing here touches a database, a clock or the network. The
 * database trigger that repeats the table comes with the payment tables (phase 104). The rule that matters most: a payment is `confirmed` only with
 * `provider_confirmed` or `merchant_confirmed`. A customer's screenshot or reference is NEVER proof by itself, and neither the AI nor the customer
 * ever changes a payment status.
 */
export const PAYMENT_STATUSES = [
  "pending",
  "awaiting_review",
  "authorized",
  "confirmed",
  "failed",
  "cancelled",
  "partially_refunded",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const VERIFICATION_LEVELS = [
  "none",
  "screenshot_checked",
  "provider_confirmed",
  "merchant_confirmed",
] as const;
export type VerificationLevel = (typeof VERIFICATION_LEVELS)[number];

export const PAYMENT_METHODS = ["cod", "gateway_link", "manual_wallet"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Only the merchant (a person) and the system (backend and worker, on a provider signal or a clock) change a payment. */
export const PAYMENT_ACTORS = ["merchant", "system"] as const;
export type PaymentActor = (typeof PAYMENT_ACTORS)[number];

export interface PaymentTransition {
  /** `null` is the opening of a payment record (at order acceptance). */
  from: PaymentStatus | null;
  to: PaymentStatus;
  methods: readonly PaymentMethod[];
  actors: readonly PaymentActor[];
  rule: string;
}

const ALL: readonly PaymentMethod[] = PAYMENT_METHODS;
const BOTH: readonly PaymentActor[] = ["merchant", "system"];
const SYSTEM: readonly PaymentActor[] = ["system"];

export const PAYMENT_TRANSITIONS: readonly PaymentTransition[] = [
  { from: null, to: "pending", methods: ALL, actors: SYSTEM, rule: "opened" },
  {
    from: "pending",
    to: "awaiting_review",
    methods: ["manual_wallet"],
    actors: SYSTEM,
    rule: "proof_received",
  },
  {
    from: "pending",
    to: "authorized",
    methods: ["gateway_link"],
    actors: SYSTEM,
    rule: "authorized_by_provider",
  },
  {
    from: "pending",
    to: "confirmed",
    methods: ["cod", "gateway_link"],
    actors: BOTH,
    rule: "cash_collected_or_provider_confirmed",
  },
  {
    from: "pending",
    to: "failed",
    methods: ["gateway_link", "manual_wallet"],
    actors: SYSTEM,
    rule: "expired_or_failed",
  },
  { from: "pending", to: "cancelled", methods: ALL, actors: BOTH, rule: "order_cancelled" },
  {
    from: "awaiting_review",
    to: "confirmed",
    methods: ["manual_wallet"],
    actors: BOTH,
    rule: "reviewed_ok",
  },
  {
    from: "awaiting_review",
    to: "failed",
    methods: ["manual_wallet"],
    actors: BOTH,
    rule: "rejected_or_expired",
  },
  {
    from: "awaiting_review",
    to: "cancelled",
    methods: ["manual_wallet"],
    actors: BOTH,
    rule: "order_cancelled",
  },
  {
    from: "authorized",
    to: "confirmed",
    methods: ["gateway_link"],
    actors: SYSTEM,
    rule: "captured",
  },
  {
    from: "authorized",
    to: "failed",
    methods: ["gateway_link"],
    actors: SYSTEM,
    rule: "authorization_failed",
  },
  {
    from: "authorized",
    to: "cancelled",
    methods: ["gateway_link"],
    actors: SYSTEM,
    rule: "authorization_voided",
  },
  {
    from: "confirmed",
    to: "partially_refunded",
    methods: ALL,
    actors: SYSTEM,
    rule: "partly_refunded",
  },
  { from: "confirmed", to: "refunded", methods: ALL, actors: SYSTEM, rule: "fully_refunded" },
  {
    from: "partially_refunded",
    to: "refunded",
    methods: ALL,
    actors: SYSTEM,
    rule: "rest_refunded",
  },
];

/** "from>to" for every move, `-` for the opening. The text the database trigger of phase 104 is compared with. */
export const PAYMENT_TRANSITION_PAIRS: readonly string[] = PAYMENT_TRANSITIONS.map(
  (t) => `${t.from ?? "-"}>${t.to}`,
);

export const isPaymentStatus = (v: unknown): v is PaymentStatus =>
  typeof v === "string" && (PAYMENT_STATUSES as readonly string[]).includes(v);
export const isPaymentMethod = (v: unknown): v is PaymentMethod =>
  typeof v === "string" && (PAYMENT_METHODS as readonly string[]).includes(v);
/** A payment that can no longer change. `confirmed` is not final: it can still be refunded. */
export const isFinalPaymentStatus = (s: PaymentStatus): boolean =>
  s === "failed" || s === "cancelled" || s === "refunded";
/** A confirmed payment: the money is really in (or, for cash, really collected). */
export const isPaidStatus = (s: PaymentStatus): boolean =>
  s === "confirmed" || s === "partially_refunded";

/** The statuses a payment of this method may move to from `from`. */
export function allowedNextPayment(from: PaymentStatus, method: PaymentMethod): PaymentStatus[] {
  return PAYMENT_TRANSITIONS.filter((t) => t.from === from && t.methods.includes(method)).map(
    (t) => t.to,
  );
}

export interface PaymentTransitionRequest {
  from: PaymentStatus | null;
  to: PaymentStatus;
  actor: PaymentActor;
  method: PaymentMethod;
  /** Facts the caller (the backend) has established. They are never taken from a customer or the AI. */
  facts?: {
    /** COD: the delivery is `delivered`. */
    delivered?: boolean | undefined;
    /** COD: the cash collection is recorded or settled. */
    cashRecorded?: boolean | undefined;
    /** Gateway: our own call to the provider read the real status as paid (after a verified webhook). */
    providerConfirmed?: boolean | undefined;
    /** Manual wallet: the layered checks of `screenshotChecks` found nothing wrong. */
    proofChecksPassed?: boolean | undefined;
    /** Refund: an approved refund record exists and the refunds still add up to at most the payment. */
    refundApproved?: boolean | undefined;
  };
  reason?: string | undefined;
}

export type PaymentVerdict =
  | { ok: true; rule: string; verification: VerificationLevel | "unchanged" }
  | {
      ok: false;
      code:
        | "invalid_transition"
        | "method_not_allowed"
        | "actor_not_allowed"
        | "guard_failed"
        | "reason_required";
      allowed: PaymentStatus[];
    };

/**
 * Decides one move. Order of checks: the pair is in the table; the method may use it; the actor may do it; the guards of the move (the facts the
 * backend established); a failure or cancellation needs a reason. The answer says which verification level the payment has AFTER the move. Never throws.
 */
export function checkPaymentTransition(req: PaymentTransitionRequest): PaymentVerdict {
  const allowed =
    req.from === null ? ["pending" as const] : allowedNextPayment(req.from, req.method);
  const pair = PAYMENT_TRANSITIONS.filter((x) => x.from === req.from && x.to === req.to);
  if (pair.length === 0) return { ok: false, code: "invalid_transition", allowed };
  const t = pair.find((x) => x.methods.includes(req.method));
  if (!t) return { ok: false, code: "method_not_allowed", allowed };
  if (!t.actors.includes(req.actor)) return { ok: false, code: "actor_not_allowed", allowed };
  const f = req.facts ?? {};
  let verification: VerificationLevel | "unchanged" = "unchanged";

  if (t.to === "awaiting_review") {
    // A failed check does not reject and does not confirm: it goes to the merchant, flagged, and the level stays `none`.
    verification = f.proofChecksPassed === true ? "screenshot_checked" : "none";
  } else if (t.to === "authorized") {
    if (f.providerConfirmed !== true) return { ok: false, code: "guard_failed", allowed };
    verification = "provider_confirmed";
  } else if (t.to === "confirmed") {
    if (t.from === "pending" && req.method === "cod") {
      if (f.delivered !== true || f.cashRecorded !== true)
        return { ok: false, code: "guard_failed", allowed };
      verification = "merchant_confirmed";
    } else if (t.from === "pending" && req.method === "gateway_link") {
      // Only our own read of the provider's real status, by the system, confirms a link payment.
      if (req.actor !== "system" || f.providerConfirmed !== true)
        return {
          ok: false,
          code: req.actor !== "system" ? "actor_not_allowed" : "guard_failed",
          allowed,
        };
      verification = "provider_confirmed";
    } else if (t.from === "authorized") {
      if (f.providerConfirmed !== true) return { ok: false, code: "guard_failed", allowed };
      verification = "provider_confirmed";
    } else if (t.from === "awaiting_review") {
      // The merchant's word, or a provider or bank signal read by the system. Never the customer's proof.
      if (req.actor === "system" && f.providerConfirmed !== true)
        return { ok: false, code: "guard_failed", allowed };
      verification = req.actor === "merchant" ? "merchant_confirmed" : "provider_confirmed";
    }
  } else if (t.to === "partially_refunded" || t.to === "refunded") {
    if (f.refundApproved !== true) return { ok: false, code: "guard_failed", allowed };
  }
  if (
    (t.to === "failed" || t.to === "cancelled") &&
    (req.reason === undefined || req.reason.trim().length === 0)
  )
    return { ok: false, code: "reason_required", allowed };
  return { ok: true, rule: t.rule, verification };
}

/** A payment may be `confirmed` (or refunded) only with one of these two levels. The database check of phase 104 repeats it. */
export const isProofLevel = (v: VerificationLevel): boolean =>
  v === "provider_confirmed" || v === "merchant_confirmed";
