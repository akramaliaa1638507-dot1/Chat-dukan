import { IMAGE_KINDS } from "./schema.js";
import type { ImageAnalysis, PaymentFields } from "./schema.js";

/** Below this the picture is never trusted as classified: the shop looks at it. */
export const IMAGE_CONFIDENCE_FLOOR_MILLI = 600;
/** The largest amount we keep, in minor units (100 million major units). A bigger reading is treated as a misreading. */
export const MAX_AMOUNT_MINOR = 10_000_000_000;

export const NO_PAYMENT: PaymentFields = Object.freeze({
  amount_text: null,
  currency: null,
  transaction_id: null,
  paid_at_text: null,
  sender_text: null,
  receiver_text: null,
  channel_text: null,
});

/** What the caller stores and shows. `needs_merchant` is true whenever a person must look: the picture is never decided by this code. */
export interface SettledImage {
  kind: ImageAnalysis["kind"];
  confidence_milli: number;
  legible: boolean;
  summary: string;
  payment: PaymentFields;
  /** Integer minor units read from `payment.amount_text`, or null when it is missing or ambiguous. A hint only. */
  amount_minor: number | null;
  needs_merchant: boolean;
}

/** The safe answer when nothing usable came back: a person looks. */
export const UNREADABLE_IMAGE: SettledImage = Object.freeze({
  kind: "unreadable",
  confidence_milli: 0,
  legible: false,
  summary: "",
  payment: NO_PAYMENT,
  amount_minor: null,
  needs_merchant: true,
}) as SettledImage;

const clean = (s: string | null, max: number): string | null => {
  if (s === null) return null;
  const t = s
    .replace(/[\p{Cc}\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return t === "" ? null : t;
};

/**
 * One plain amount, as written on a receipt: an optional currency word or sign on either side, thousands commas, at most two decimals.
 * Anything else (two numbers, a range, a comma used as the decimal mark, words) gives null: a wrong amount is worse than none.
 */
const AMOUNT =
  /^(?:rs\.?|pkr|inr|aed|sar|usd|₨|₹|\$)?\s*((?:\d{1,3}(?:,\d{3})+|\d+))(?:\.(\d{1,2}))?\s*(?:rs\.?|pkr|inr|aed|sar|usd|\/-)?$/i;

export function parseAmountMinor(text: string | null): number | null {
  if (text === null) return null;
  const arabic = text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  const m = AMOUNT.exec(arabic.trim());
  if (!m) return null;
  const whole = Number((m[1] ?? "").replace(/,/g, ""));
  const cents = Number((m[2] ?? "").padEnd(2, "0"));
  const minor = whole * 100 + cents;
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_AMOUNT_MINOR) return null;
  return minor;
}

/**
 * Post checks of our own on an answer that already passed the schema. Clean every text, drop the payment block unless the picture was
 * classified as a payment screenshot, read the amount into minor units, and force `needs_merchant`: a payment screenshot, a document, an
 * unreadable or doubtful picture always goes to a person. This code never decides a payment, never invents a field and never raises the
 * model's confidence.
 */
export function settleImage(a: ImageAnalysis): SettledImage {
  const isPayment = a.kind === "payment_screenshot";
  const payment: PaymentFields =
    isPayment && a.legible
      ? {
          amount_text: clean(a.payment.amount_text, 40),
          currency: clean(a.payment.currency, 8),
          transaction_id: clean(a.payment.transaction_id, 64),
          paid_at_text: clean(a.payment.paid_at_text, 40),
          sender_text: clean(a.payment.sender_text, 80),
          receiver_text: clean(a.payment.receiver_text, 80),
          channel_text: clean(a.payment.channel_text, 40),
        }
      : NO_PAYMENT;
  const legible = a.kind === "unreadable" ? false : a.legible;
  const needs =
    a.kind !== "product_photo" && a.kind !== "other"
      ? true
      : !legible || a.confidence_milli < IMAGE_CONFIDENCE_FLOOR_MILLI;
  return {
    kind: a.kind,
    confidence_milli: a.confidence_milli,
    legible,
    summary: clean(a.summary, 200) ?? "",
    payment,
    amount_minor: parseAmountMinor(payment.amount_text),
    needs_merchant: needs,
  };
}

/**
 * Reads a stored analysis (`message_media.analysis`) back. Our own worker wrote it, but a row can be old or edited by hand, so only the
 * three fields the reply turn depends on are checked: a known kind, a boolean `needs_merchant` and a text summary. Anything else gives
 * null (the turn then treats the picture as one a person looks at, never as a clear one).
 */
export function parseStoredImage(value: unknown): SettledImage | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const kind = IMAGE_KINDS.find((k) => k === v["kind"]);
  if (
    kind === undefined ||
    typeof v["needs_merchant"] !== "boolean" ||
    typeof v["summary"] !== "string"
  )
    return null;
  return {
    kind,
    confidence_milli: typeof v["confidence_milli"] === "number" ? v["confidence_milli"] : 0,
    legible: v["legible"] === true,
    summary: v["summary"],
    payment: NO_PAYMENT,
    amount_minor: null,
    needs_merchant: v["needs_merchant"],
  };
}
