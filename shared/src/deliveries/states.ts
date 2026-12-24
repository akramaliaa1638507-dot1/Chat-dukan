/**
 * Phase 115 (old name 39, part 1): the DELIVERY STATE MACHINE and the cash on delivery rules, pure code. Source of truth for the table is docs/02 section 76;
 * a contract test (`states.contract.test.ts`) fails when this table and that document disagree, and a backend test fails when a move here is not a move of the
 * courier status machine of phase 13 (`backend/src/couriers/adapter.ts`), whose status words these are. Nothing here touches a database, a clock or the network.
 * The tables and triggers come in phase 116, the service and routes in 117, the screens (merchant and rider) in 118.
 *
 * The rules that matter most: (1) a delivery is separate from its order: they talk only through events (`deliveryEventsFor`); (2) a delivery never moves
 * backwards and the four end states never change; (3) an own rider moves a delivery step by step and only his own; a courier delivery is moved by the system
 * from the courier's reports (they may skip steps and arrive late: the table lets the system skip forward, never back); (4) a delivery with cash on delivery
 * is `delivered` only after the cash that was collected is RECORDED; the payment becomes confirmed later, by the merchant's or the settlement's step; (5) the AI
 * never moves a delivery.
 */
export const DELIVERY_STATUSES = [
  "requested",
  "assigned",
  "picked_up",
  "in_transit",
  "delivered",
  "failed",
  "returned",
  "cancelled",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/** `own_rider`: the merchant's own rider moves it through the rider screen. `courier`: a courier company; the system moves it from the courier's reports. */
export const DELIVERY_METHODS = ["own_rider", "courier"] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

/** Who makes a move. A rider is a member of the shop with the rider role; the AI is not an actor of any delivery move. */
export const DELIVERY_ACTORS = ["merchant", "rider", "system"] as const;
export type DeliveryActor = (typeof DELIVERY_ACTORS)[number];

/** Codes for why a delivery failed; a free text note is a separate field and never replaces the code. */
export const DELIVERY_FAILURE_REASONS = [
  "customer_unreachable",
  "customer_not_home",
  "address_not_found",
  "customer_refused",
  "goods_damaged",
  "payment_not_ready",
  "other",
] as const;
export type DeliveryFailureReason = (typeof DELIVERY_FAILURE_REASONS)[number];

export interface DeliveryTransition {
  /** `null` is the opening of a delivery record. */
  from: DeliveryStatus | null;
  to: DeliveryStatus;
  methods: readonly DeliveryMethod[];
  actors: readonly DeliveryActor[];
  rule: string;
}

const OWN: readonly DeliveryMethod[] = ["own_rider"];
const COURIER: readonly DeliveryMethod[] = ["courier"];
const BOTH: readonly DeliveryMethod[] = DELIVERY_METHODS;
const MERCHANT: readonly DeliveryActor[] = ["merchant"];
const RIDER_OR_MERCHANT: readonly DeliveryActor[] = ["rider", "merchant"];
const SYSTEM: readonly DeliveryActor[] = ["system"];

export const DELIVERY_TRANSITIONS: readonly DeliveryTransition[] = [
  { from: null, to: "requested", methods: BOTH, actors: ["merchant", "system"], rule: "opened" },
  // Own rider: the merchant gives it to a rider; the rider (or the merchant for him) moves it step by step.
  { from: "requested", to: "assigned", methods: OWN, actors: MERCHANT, rule: "rider_assigned" },
  {
    from: "assigned",
    to: "picked_up",
    methods: OWN,
    actors: RIDER_OR_MERCHANT,
    rule: "rider_picked_up",
  },
  {
    from: "picked_up",
    to: "in_transit",
    methods: OWN,
    actors: RIDER_OR_MERCHANT,
    rule: "rider_on_the_way",
  },
  {
    from: "in_transit",
    to: "delivered",
    methods: OWN,
    actors: RIDER_OR_MERCHANT,
    rule: "rider_delivered",
  },
  {
    from: "picked_up",
    to: "failed",
    methods: OWN,
    actors: RIDER_OR_MERCHANT,
    rule: "rider_could_not_deliver",
  },
  {
    from: "in_transit",
    to: "failed",
    methods: OWN,
    actors: RIDER_OR_MERCHANT,
    rule: "rider_could_not_deliver_on_the_way",
  },
  { from: "failed", to: "returned", methods: OWN, actors: MERCHANT, rule: "goods_back_at_shop" },
  {
    from: "picked_up",
    to: "returned",
    methods: OWN,
    actors: MERCHANT,
    rule: "goods_back_before_the_way",
  },
  {
    from: "in_transit",
    to: "returned",
    methods: OWN,
    actors: MERCHANT,
    rule: "goods_back_from_the_way",
  },
  // Courier: the system moves it from the courier's reports. A late or out of order report may skip steps forward, never back (the table of phase 13).
  { from: "requested", to: "assigned", methods: COURIER, actors: SYSTEM, rule: "courier_booked" },
  {
    from: "requested",
    to: "picked_up",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_report_skipped_to_picked_up",
  },
  {
    from: "requested",
    to: "in_transit",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_report_skipped_to_in_transit",
  },
  {
    from: "requested",
    to: "delivered",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_report_skipped_to_delivered",
  },
  {
    from: "requested",
    to: "failed",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_report_failed_early",
  },
  {
    from: "assigned",
    to: "picked_up",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_picked_up",
  },
  {
    from: "assigned",
    to: "in_transit",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_report_skipped_to_in_transit_from_assigned",
  },
  {
    from: "assigned",
    to: "delivered",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_report_skipped_to_delivered_from_assigned",
  },
  {
    from: "assigned",
    to: "failed",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_report_failed_from_assigned",
  },
  {
    from: "picked_up",
    to: "in_transit",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_in_transit",
  },
  {
    from: "picked_up",
    to: "delivered",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_delivered_from_picked_up",
  },
  {
    from: "picked_up",
    to: "failed",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_failed_from_picked_up",
  },
  {
    from: "picked_up",
    to: "returned",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_returned_from_picked_up",
  },
  {
    from: "in_transit",
    to: "delivered",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_delivered",
  },
  { from: "in_transit", to: "failed", methods: COURIER, actors: SYSTEM, rule: "courier_failed" },
  {
    from: "in_transit",
    to: "returned",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_returned_from_the_way",
  },
  {
    from: "failed",
    to: "returned",
    methods: COURIER,
    actors: SYSTEM,
    rule: "courier_returned_after_failure",
  },
  // Both methods: before the goods leave, the merchant (or the system, for a booking the courier refused) cancels.
  {
    from: "requested",
    to: "cancelled",
    methods: BOTH,
    actors: ["merchant", "system"],
    rule: "cancelled_before_assignment",
  },
  {
    from: "assigned",
    to: "cancelled",
    methods: BOTH,
    actors: ["merchant", "system"],
    rule: "cancelled_before_pickup",
  },
];

/** "from>to" for every move, `-` for the opening, repeated for each method (the same pair appears once per method set). */
export const DELIVERY_TRANSITION_PAIRS: readonly string[] = DELIVERY_TRANSITIONS.map(
  (t) => `${t.from ?? "-"}>${t.to}`,
);

export const isDeliveryStatus = (v: unknown): v is DeliveryStatus =>
  typeof v === "string" && (DELIVERY_STATUSES as readonly string[]).includes(v);
export const isDeliveryFailureReason = (v: unknown): v is DeliveryFailureReason =>
  typeof v === "string" && (DELIVERY_FAILURE_REASONS as readonly string[]).includes(v);
export const isFinalDeliveryStatus = (s: DeliveryStatus): boolean =>
  s === "delivered" || s === "returned" || s === "cancelled";
/** `failed` is not final: the goods may still come back (`returned`). */
export const isOpenDeliveryStatus = (s: DeliveryStatus): boolean =>
  !isFinalDeliveryStatus(s) && s !== "failed";

/** The statuses a delivery of this method may move to from `from`, whoever moves it. */
export function allowedNextDelivery(
  from: DeliveryStatus,
  method: DeliveryMethod,
): DeliveryStatus[] {
  return [
    ...new Set(
      DELIVERY_TRANSITIONS.filter((t) => t.from === from && t.methods.includes(method)).map(
        (t) => t.to,
      ),
    ),
  ];
}

export type CodCollection =
  | { ok: true; matches: boolean; shortMinor: number; overMinor: number }
  | { ok: false; code: "bad_amount" | "no_cod_due" };

/**
 * Checks the cash a rider (or a courier report) says was collected against the cash due (`cod_amount_minor`). Both are whole numbers of minor units. A shortage
 * or an excess is not refused (the rider is at the door): it is recorded with its size so the merchant sees it before the settlement. A delivery without cash
 * on delivery has no cash to record.
 */
export function checkCodCollection(codDueMinor: number, collectedMinor: number): CodCollection {
  if (!Number.isSafeInteger(codDueMinor) || codDueMinor <= 0)
    return { ok: false, code: "no_cod_due" };
  if (
    !Number.isSafeInteger(collectedMinor) ||
    collectedMinor < 0 ||
    collectedMinor > 10_000_000_000
  )
    return { ok: false, code: "bad_amount" };
  return {
    ok: true,
    matches: collectedMinor === codDueMinor,
    shortMinor: Math.max(0, codDueMinor - collectedMinor),
    overMinor: Math.max(0, collectedMinor - codDueMinor),
  };
}

/** The rider hands the cash to the merchant (`cod_settled_at`): only for a delivered delivery with cash recorded, once. */
export const canSettleCod = (
  status: DeliveryStatus,
  collectedMinor: number,
  alreadySettled: boolean,
): boolean =>
  status === "delivered" &&
  Number.isSafeInteger(collectedMinor) &&
  collectedMinor > 0 &&
  !alreadySettled;

export interface DeliveryTransitionRequest {
  from: DeliveryStatus | null;
  to: DeliveryStatus;
  actor: DeliveryActor;
  method: DeliveryMethod;
  /** Facts the caller (the backend) has established. They are never taken from a customer or the AI. */
  facts?: {
    /** `assigned` (own rider): the assignee is an active member of the shop with the rider role. */
    assigneeIsRider?: boolean | undefined;
    /** A rider's move: the rider is the one this delivery is assigned to. */
    actorIsAssignee?: boolean | undefined;
    /** The delivery carries cash on delivery. */
    codDue?: boolean | undefined;
    /** The collected cash was recorded (rider's entry or the courier's report). */
    codRecorded?: boolean | undefined;
  };
  reasonCode?: string | undefined;
  reason?: string | undefined;
}

export type DeliveryVerdict =
  | { ok: true; rule: string }
  | {
      ok: false;
      code:
        | "invalid_transition"
        | "method_not_allowed"
        | "actor_not_allowed"
        | "guard_failed"
        | "reason_required";
      allowed: DeliveryStatus[];
    };

/**
 * Decides one move. Order of checks: the pair is in the table; the method may use it; the actor may do it; the guards of the move; a failure needs a reason
 * code and a cancellation a reason. Never throws.
 */
export function checkDeliveryTransition(req: DeliveryTransitionRequest): DeliveryVerdict {
  const allowed =
    req.from === null ? ["requested" as const] : allowedNextDelivery(req.from, req.method);
  const pair = DELIVERY_TRANSITIONS.filter((x) => x.from === req.from && x.to === req.to);
  if (pair.length === 0) return { ok: false, code: "invalid_transition", allowed };
  const t = pair.find((x) => x.methods.includes(req.method));
  if (!t) return { ok: false, code: "method_not_allowed", allowed };
  if (!t.actors.includes(req.actor)) return { ok: false, code: "actor_not_allowed", allowed };
  const f = req.facts ?? {};
  if (t.to === "assigned" && t.methods.includes("own_rider") && f.assigneeIsRider !== true)
    return { ok: false, code: "guard_failed", allowed };
  // A rider moves only his own delivery. The merchant moves any of his shop's.
  if (req.actor === "rider" && f.actorIsAssignee !== true)
    return { ok: false, code: "guard_failed", allowed };
  // Cash comes first: no delivery with cash on delivery is delivered before the collected cash is recorded.
  if (t.to === "delivered" && f.codDue === true && f.codRecorded !== true)
    return { ok: false, code: "guard_failed", allowed };
  if (t.to === "failed" && !isDeliveryFailureReason(req.reasonCode))
    return { ok: false, code: "reason_required", allowed };
  if (t.to === "cancelled" && (req.reason === undefined || req.reason.trim().length === 0))
    return { ok: false, code: "reason_required", allowed };
  return { ok: true, rule: t.rule };
}

/** The typed events a move writes (docs/02 section 31). The order service reacts to them; it never reads a courier's status. */
export type DeliveryEventType =
  | "delivery.requested"
  | "delivery.booked"
  | "delivery.status_changed"
  | "delivery.failed"
  | "delivery.delivered";
export function deliveryEventsFor(
  from: DeliveryStatus | null,
  to: DeliveryStatus,
  method: DeliveryMethod,
): DeliveryEventType[] {
  if (from === null) return ["delivery.requested"];
  const out: DeliveryEventType[] = ["delivery.status_changed"];
  if (to === "assigned" && method === "courier") out.push("delivery.booked");
  if (to === "failed") out.push("delivery.failed");
  if (to === "delivered") out.push("delivery.delivered");
  return out;
}
