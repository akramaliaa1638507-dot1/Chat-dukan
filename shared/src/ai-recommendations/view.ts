import { getCurrency } from "../registry/currencies.js";
import { parseCashText } from "../deliveries/view.js";
import type { RecommendationResponse } from "./api.js";

/**
 * Phase 126 (old name 39A, part 4c): what the refund advice screen shows and checks before it asks the server, shared by the web and (phase 127) the phone.
 * The amount check mirrors the server (a positive amount, never above the recommendation's ceiling); the server and the database check it again, this only saves a trip.
 * Seeing the screen needs `payments.read`; the two buttons need `refunds.approve`. The menu and the buttons are a convenience, never the protection.
 */
export type AmountCheck =
  { ok: true; amountMinor: number } | { ok: false; code: "bad_amount" | "amount_too_high" };

/** An amount typed by a person, checked against the recommendation (`amount_too_high` is a message key of the screen, `bad_amount` too). */
export function checkConvertAmount(
  text: string,
  rec: Pick<RecommendationResponse, "currency" | "max_refundable_minor">,
): AmountCheck {
  const minor = parseCashText(text, rec.currency);
  if (minor === null || minor < 1) return { ok: false, code: "bad_amount" };
  if (minor > rec.max_refundable_minor) return { ok: false, code: "amount_too_high" };
  return { ok: true, amountMinor: minor };
}

/** Minor units as the text a person edits ("5000" for PKR 5,000.00 would be "5000"; USD 12.50 is "12.50"). The reverse of `parseCashText`. */
export function minorToText(minor: number, currency: string): string {
  const c = getCurrency(currency);
  if (!c || c.minorUnit === 0) return String(minor);
  const s = String(minor).padStart(c.minorUnit + 1, "0");
  const whole = s.slice(0, s.length - c.minorUnit);
  const frac = s.slice(s.length - c.minorUnit);
  return /^0+$/.test(frac) ? whole : `${whole}.${frac}`;
}

/** Only an open recommendation can be decided; the buttons also need `refunds.approve`. */
export const canDecideRecommendation = (
  rec: Pick<RecommendationResponse, "status" | "kind" | "payment_id">,
  permissions: readonly string[],
): boolean =>
  rec.status === "open" &&
  rec.kind === "refund" &&
  rec.payment_id !== null &&
  permissions.includes("refunds.approve");

/** The set-up section is for people who may manage the assistant. */
export const canManageAssistant = (permissions: readonly string[]): boolean =>
  permissions.includes("ai.manage");
