import { getCurrency } from "../registry/currencies.js";
import { canSettleCod, checkDeliveryTransition } from "./states.js";
import type { DeliveryResponse } from "./api.js";
import type { DeliveryStatus } from "./states.js";

/**
 * Phase 120: what a delivery screen shows and which buttons it offers, shared by the web and the phone. The buttons come from the SAME rules as the server
 * (`checkDeliveryTransition`, `canSettleCod`), so a screen never offers a move the server would refuse for the person's role. The menu and the buttons are a convenience,
 * never the protection: the server and the database check every move again.
 */
export type DeliveryAction =
  | "assign"
  | "pickUp"
  | "startTransit"
  | "recordCash"
  | "deliver"
  | "fail"
  | "returnBack"
  | "cancel"
  | "settle";

/** The order the buttons are shown in: the next step first, the way out last. */
const ORDER: readonly DeliveryAction[] = [
  "assign",
  "pickUp",
  "startTransit",
  "recordCash",
  "deliver",
  "settle",
  "fail",
  "returnBack",
  "cancel",
];

const MOVES: { action: Exclude<DeliveryAction, "recordCash" | "settle">; to: DeliveryStatus }[] = [
  { action: "assign", to: "assigned" },
  { action: "pickUp", to: "picked_up" },
  { action: "startTransit", to: "in_transit" },
  { action: "deliver", to: "delivered" },
  { action: "fail", to: "failed" },
  { action: "returnBack", to: "returned" },
  { action: "cancel", to: "cancelled" },
];

/** `isMerchant`: the person may assign (`delivery.assign`); otherwise he is a rider (`delivery.update`). A rider is offered only the steps of his own delivery. */
export function deliveryActions(
  d: Pick<
    DeliveryResponse,
    | "status"
    | "method"
    | "assignee_user_id"
    | "cod_amount_minor"
    | "cod_collected_minor"
    | "cod_settled_at"
  >,
  who: { isMerchant: boolean; userId: string },
): DeliveryAction[] {
  const actor = who.isMerchant ? "merchant" : "rider";
  const out: DeliveryAction[] = [];
  for (const m of MOVES) {
    const v = checkDeliveryTransition({
      from: d.status,
      to: m.to,
      actor,
      method: d.method,
      facts: {
        assigneeIsRider: true,
        actorIsAssignee: actor === "rider" ? d.assignee_user_id === who.userId : undefined,
        codDue: d.cod_amount_minor !== null,
        codRecorded: d.cod_collected_minor !== null,
      },
      ...(m.to === "failed" ? { reasonCode: "other" as const } : {}),
      ...(m.to === "cancelled" ? { reason: "x" } : {}),
    });
    if (v.ok) out.push(m.action);
  }
  const mine = who.isMerchant || d.assignee_user_id === who.userId;
  // Cash is recorded while the goods are on the way, once, by the rider of an own rider delivery (or the merchant). A courier reports its cash itself.
  if (
    d.method === "own_rider" &&
    d.status === "in_transit" &&
    d.cod_amount_minor !== null &&
    d.cod_collected_minor === null &&
    mine
  )
    out.push("recordCash");
  // With cash due, `deliver` is offered only after the cash is recorded (the rules already say so).
  if (
    who.isMerchant &&
    canSettleCod(d.status, d.cod_collected_minor ?? 0, d.cod_settled_at !== null)
  )
    out.push("settle");
  return ORDER.filter((a) => out.includes(a));
}

/** Cash typed by a person ("5300", "5,300.50") to minor units of the currency; `null` when it is not an amount. Zero is allowed (nothing was collected). */
export function parseCashText(text: string, currency: string): number | null {
  const c = getCurrency(currency);
  if (!c) return null;
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/,/g, ""));
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(c.minorUnit, "0").slice(0, c.minorUnit);
  const minor = Number(`${m[1]}${frac}`);
  return Number.isSafeInteger(minor) && minor <= 10_000_000_000 ? minor : null;
}

/** Cash short or over, from the figures of a delivery; `null` before the cash is recorded or when there is no cash due. */
export function cashGap(
  d: Pick<DeliveryResponse, "cod_amount_minor" | "cod_collected_minor">,
): { shortMinor: number; overMinor: number } | null {
  if (d.cod_amount_minor === null || d.cod_collected_minor === null) return null;
  return {
    shortMinor: Math.max(0, d.cod_amount_minor - d.cod_collected_minor),
    overMinor: Math.max(0, d.cod_collected_minor - d.cod_amount_minor),
  };
}

/** A delivery that is over: nothing more to do on it (the end states of the rules). */
export const isFinishedDelivery = (s: DeliveryStatus): boolean =>
  s === "delivered" || s === "failed" || s === "returned" || s === "cancelled";
