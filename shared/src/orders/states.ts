/**
 * Phase 98 (old name 34): the ORDER STATE MACHINE as pure code. Source of truth for the rules is docs/02 section 8; a contract test
 * (`states.contract.test.ts`) fails when this table and that document disagree. Nothing here touches a database, a clock or the network.
 * The database trigger that repeats the same transition table (second line of defense) comes with the orders tables (phase 99) and a test will
 * compare it with `ORDER_TRANSITION_PAIRS`. Payment and delivery have their own state machines; here they appear only as guards in the text of a
 * transition, decided by the caller (the backend), never trusted from a client.
 */
export const ORDER_STATUSES = [
  "draft",
  "awaiting_confirmation",
  "awaiting_approval",
  "accepted",
  "confirmed",
  "fulfilling",
  "completed",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Who the transition is written down for in `order_events.actor_type`. The AI never changes an order: it may only start a draft (docs/02 section 14 item 6). */
export const ORDER_ACTORS = ["customer", "merchant", "system", "ai"] as const;
export type OrderActor = (typeof ORDER_ACTORS)[number];

/** The shop's order mode (docs/02 section 8): `auto` accepts a confirmed order within the value limit, `approval` always asks the merchant. */
export type OrderMode = "auto" | "approval";

export interface OrderTransition {
  /** `null` is the creation of an order. */
  from: OrderStatus | null;
  to: OrderStatus;
  actors: readonly OrderActor[];
  /** Short stable name of the rule, used in events and tests. */
  rule: string;
}

export const ORDER_TRANSITIONS: readonly OrderTransition[] = [
  { from: null, to: "draft", actors: ["ai", "merchant", "customer", "system"], rule: "start" },
  { from: "draft", to: "awaiting_confirmation", actors: ["system"], rule: "validated" },
  {
    from: "draft",
    to: "cancelled",
    actors: ["customer", "merchant", "system"],
    rule: "abandoned_or_expired",
  },
  {
    from: "awaiting_confirmation",
    to: "awaiting_approval",
    actors: ["customer"],
    rule: "confirmed_needs_approval",
  },
  { from: "awaiting_confirmation", to: "accepted", actors: ["customer"], rule: "confirmed_auto" },
  {
    from: "awaiting_confirmation",
    to: "cancelled",
    actors: ["customer", "merchant", "system"],
    rule: "declined_or_expired",
  },
  { from: "awaiting_approval", to: "accepted", actors: ["merchant"], rule: "approved" },
  {
    from: "awaiting_approval",
    to: "cancelled",
    actors: ["merchant", "system"],
    rule: "rejected_or_timed_out",
  },
  {
    from: "accepted",
    to: "confirmed",
    actors: ["merchant", "system"],
    rule: "confirmation_rule_met",
  },
  {
    from: "accepted",
    to: "cancelled",
    actors: ["customer", "merchant", "system"],
    rule: "cancelled_or_reservation_expired",
  },
  { from: "confirmed", to: "fulfilling", actors: ["system"], rule: "delivery_started" },
  {
    from: "confirmed",
    to: "cancelled",
    actors: ["customer", "merchant", "system"],
    rule: "cancelled_before_dispatch",
  },
  { from: "fulfilling", to: "completed", actors: ["system"], rule: "delivered_and_paid" },
  { from: "fulfilling", to: "cancelled", actors: ["merchant"], rule: "failed_delivery_cancelled" },
];

/** "from>to" for every transition, `-` for creation. The text the database trigger of phase 99 is compared with. */
export const ORDER_TRANSITION_PAIRS: readonly string[] = ORDER_TRANSITIONS.map(
  (t) => `${t.from ?? "-"}>${t.to}`,
);

export const isOrderStatus = (v: unknown): v is OrderStatus =>
  typeof v === "string" && (ORDER_STATUSES as readonly string[]).includes(v);
export const isTerminalStatus = (s: OrderStatus): boolean => s === "completed" || s === "cancelled";

/** The statuses an order in `from` may move to (docs/02: the API answers 409 invalid_transition with this list). */
export function allowedNext(from: OrderStatus): OrderStatus[] {
  return ORDER_TRANSITIONS.filter((t) => t.from === from).map((t) => t.to);
}

export interface TransitionRequest {
  from: OrderStatus | null;
  to: OrderStatus;
  actor: OrderActor;
  /** Needed for the two moves out of `awaiting_confirmation`. */
  mode?: OrderMode | undefined;
  totalMinor?: number | undefined;
  /** The shop's auto accept limit in minor units; `null` or missing means no limit is set (then nothing is accepted automatically). */
  autoLimitMinor?: number | null | undefined;
  /** Needed for every move to `cancelled` (stored as `cancel_reason`). */
  reason?: string | undefined;
}

export type TransitionVerdict =
  | { ok: true; rule: string }
  | {
      ok: false;
      code: "invalid_transition" | "actor_not_allowed" | "guard_failed" | "reason_required";
      allowed: OrderStatus[];
    };

/** True when the order may be accepted without the merchant: the shop is in `auto` mode and the total is within a set limit. */
export function withinAutoLimit(
  mode: OrderMode | undefined,
  totalMinor: number | undefined,
  autoLimitMinor: number | null | undefined,
): boolean {
  return (
    mode === "auto" &&
    Number.isSafeInteger(totalMinor) &&
    (totalMinor as number) >= 0 &&
    Number.isSafeInteger(autoLimitMinor) &&
    (autoLimitMinor as number) >= 0 &&
    (totalMinor as number) <= (autoLimitMinor as number)
  );
}

/**
 * Decides one transition. Order of checks: is the move in the table; is the actor one of those allowed; the guards of the move (the two
 * moves out of `awaiting_confirmation` depend on the mode and the limit, and are never both open); a cancellation needs a reason.
 * The answer carries the allowed next statuses so the API can build the 409 answer. It never throws.
 */
export function checkTransition(req: TransitionRequest): TransitionVerdict {
  const allowed = req.from === null ? ["draft" as const] : allowedNext(req.from);
  const t = ORDER_TRANSITIONS.find((x) => x.from === req.from && x.to === req.to);
  if (!t) return { ok: false, code: "invalid_transition", allowed };
  if (!t.actors.includes(req.actor)) return { ok: false, code: "actor_not_allowed", allowed };
  if (t.from === "awaiting_confirmation") {
    const auto = withinAutoLimit(req.mode, req.totalMinor, req.autoLimitMinor);
    // Fail closed: when the mode or the figures are missing or odd, the order goes to the merchant, never straight to accepted.
    if (t.to === "accepted" && !auto) return { ok: false, code: "guard_failed", allowed };
    if (t.to === "awaiting_approval" && auto) return { ok: false, code: "guard_failed", allowed };
  }
  if (t.to === "cancelled" && (req.reason === undefined || req.reason.trim().length === 0))
    return { ok: false, code: "reason_required", allowed };
  return { ok: true, rule: t.rule };
}

/** The body of the 409 answer (docs/02 section 8). */
export function invalidTransitionBody(
  from: OrderStatus,
  to: OrderStatus,
): { code: "invalid_transition"; from: OrderStatus; to: OrderStatus; allowed: OrderStatus[] } {
  return { code: "invalid_transition", from, to, allowed: allowedNext(from) };
}
