import { MAX_REPLY_CHARS } from "./schema.js";
import type { PromptFacts } from "./facts.js";

/**
 * Our own check of a reply text before it can reach a customer (phase 28A). PURE. The model is never trusted with a number: every
 * number in the text must be one the facts contain (a price, a quantity, a total, a stock count, a minimum). A text that brings a link,
 * markup, a control character, a payment method the shop does not offer or any other number is refused and the fixed text is sent instead.
 * This is a safety net, not a proof of good writing: tone and wording are judged by the prompt and its evaluation.
 */
export type VerifyReason =
  "empty" | "too_long" | "control" | "markup" | "link" | "number" | "payment_claim";

/** Arabic-Indic and Persian digits and the Arabic decimal and thousands marks to plain characters, so "١٢٥٠" and "1250" are the same number. */
export function toPlainDigits(s: string): string {
  return s
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, ",");
}

/** "1,250.50" and "1250.5" and "01250.50" are one number. Anything that is not a plain number stays as it is and so never matches. */
export function canonNumber(token: string): string {
  let t = token.replace(/,/g, "");
  if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.$/, "");
  return t.replace(/^0+(?=\d)/, "");
}

const NUMBER = /\d+(?:[.,]\d+)*/g;

/** Every number token of a text, canonical. List markers at the start of a line ("1. ", "2) ") are not numbers of the reply. */
export function numbersIn(text: string): string[] {
  const plain = toPlainDigits(text).replace(/^[ \t]*\d{1,2}[.)][ \t]/gm, "");
  return (plain.match(NUMBER) ?? []).map(canonNumber);
}

/** The numbers the facts hold: every number and every number inside a text of the view. */
export function allowedNumbers(view: PromptFacts): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "number") out.add(canonNumber(String(v)));
    else if (typeof v === "string") for (const n of numbersIn(v)) out.add(n);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === "object")
      Object.values(v as Record<string, unknown>).forEach(walk);
  };
  walk(view);
  return out;
}

export const LINK = /(https?:|www\.|\b[a-z0-9-]+\.(com|pk|net|org|io|in|co)\b)/i;
// Payment names that are not in the facts are claims about money the backend never made. Cash on delivery is the only method that exists (docs/02 section 52).
export const PAYMENT_LATIN =
  /\b(jazz\s?cash|easy\s?paisa|raast|sada\s?pay|naya\s?pay|paypal|stripe|visa|mastercard|bank transfer|credit card|debit card|online payment|advance payment)\b/i;
export const PAYMENT_URDU =
  /(جاز\s?کیش|ایزی\s?پیسہ|ایزی\s?پیسا|بینک ٹرانسفر|کریڈٹ کارڈ|ڈیبٹ کارڈ|آن لائن ادائیگی|ایڈوانس)/;
// eslint-disable-next-line no-control-regex
export const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function verifyReplyText(text: string, view: PromptFacts): VerifyReason | null {
  const t = text.trim();
  if (t === "") return "empty";
  if (t.length > MAX_REPLY_CHARS) return "too_long";
  if (CONTROL.test(t)) return "control";
  if (/[<>]/.test(t)) return "markup";
  if (LINK.test(t)) return "link";
  const allowed = allowedNumbers(view);
  for (const n of numbersIn(t)) if (!allowed.has(n)) return "number";
  const corpus = JSON.stringify(view);
  if (
    (PAYMENT_LATIN.test(t) && !PAYMENT_LATIN.test(corpus)) ||
    (PAYMENT_URDU.test(t) && !PAYMENT_URDU.test(corpus))
  )
    return "payment_claim";
  return null;
}
