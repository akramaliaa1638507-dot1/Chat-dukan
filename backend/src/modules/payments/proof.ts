import type { PaymentMethod } from "@chatdukan/shared";

/**
 * Phase 105: the pure helpers that turn what the AI READ from a customer's picture into the facts `screenshotChecks` (phase 103) compares. Nothing here
 * decides a payment: the picture is a claim. A reading that cannot be turned into a safe value becomes `null`, and `screenshotChecks` then flags it,
 * so a doubtful proof reaches the merchant flagged instead of being trusted.
 */

/** A proof may show a payment made this long BEFORE the payment record was opened (a customer who pays right after saying yes). */
export const PROOF_WINDOW_BEFORE_MINUTES = 60;
/** Clock differences between the phone of the customer and our server. */
export const PROOF_WINDOW_SKEW_MINUTES = 5;
/** How long a payment waits, by method (docs/02 section 10: link 30 minutes, manual review 24 hours; cash has no clock here). */
export const PAYMENT_EXPIRY_MINUTES: Readonly<Record<PaymentMethod, number | null>> = {
  cod: null,
  gateway_link: 30,
  manual_wallet: 24 * 60,
};

export type ExtractionConfidence = "high" | "medium" | "low";
/** The reading of the model, in thousandths, as one of three bands. Not legible is always low. */
export function confidenceBand(milli: number, legible: boolean): ExtractionConfidence {
  if (!legible || !Number.isFinite(milli) || milli < 600) return "low";
  return milli >= 850 ? "high" : "medium";
}

const REFERENCE = /^[A-Za-z0-9._-]{4,64}$/;
/** A transaction id as the database accepts it (letters, digits, . _ -, 4 to 64) with at least one digit. Spaces inside are removed; anything else gives null (so it is flagged as missing). */
export function normalizeReference(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const t = raw.replace(/\s+/g, "");
  // A real transaction id has at least one digit; a sentence or a name that lost its spaces does not.
  return REFERENCE.test(t) && /\d/.test(t) ? t : null;
}

/** Three letters only ("PKR"); a sign or a word such as "Rs" is not a currency code and gives null (not flagged: we do not guess). */
export function normalizeCurrency(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const t = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(t) ? t : null;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** Local wall time in a time zone to a UTC instant, without a date library: the offset of the zone at that instant is read with Intl, twice (daylight saving). */
function localToUtc(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  timeZone: string,
): Date | null {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return null;
  }
  const offsetAt = (t: number): number => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(
      Number(parts["year"]),
      Number(parts["month"]) - 1,
      Number(parts["day"]),
      Number(parts["hour"]),
      Number(parts["minute"]),
      Number(parts["second"]),
    );
    return asUtc - t;
  };
  const first = guess - offsetAt(guess);
  const result = guess - offsetAt(first);
  return Number.isNaN(result) ? null : new Date(result);
}

/**
 * The time printed on a receipt, read in the SHOP's time zone. Only two shapes are understood: `2026-12-06 15:45[:30]` (a `T` is fine, an explicit
 * `Z` or `+05:00` is honoured) and `06 Dec 2026 03:45 PM` / `Dec 6, 2026 15:45`. Anything else gives null, which the checks flag as a missing time.
 */
export function parseReceiptTime(text: string | null | undefined, timeZone: string): Date | null {
  if (text === null || text === undefined) return null;
  const t = text.trim();
  const iso =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(t);
  if (iso) {
    const [, y, mo, d, h, mi, s, zone] = iso;
    if (zone) {
      const z =
        zone === "Z" ? "+00:00" : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone;
      const dt = new Date(`${y}-${mo}-${d}T${String(h).padStart(2, "0")}:${mi}:${s ?? "00"}${z}`);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
    return valid(Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s ?? 0), timeZone);
  }
  const text1 =
    /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(
      t,
    );
  const text2 =
    /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(
      t,
    );
  const m = text1
    ? {
        d: text1[1],
        mon: text1[2],
        y: text1[3],
        h: text1[4],
        mi: text1[5],
        s: text1[6],
        ap: text1[7],
      }
    : text2
      ? {
          d: text2[2],
          mon: text2[1],
          y: text2[3],
          h: text2[4],
          mi: text2[5],
          s: text2[6],
          ap: text2[7],
        }
      : null;
  if (!m) return null;
  const month = MONTHS[(m.mon ?? "").toLowerCase()];
  if (month === undefined) return null;
  let hour = Number(m.h);
  if (m.ap) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m.ap.toLowerCase() === "pm" ? 12 : 0);
  }
  return valid(Number(m.y), month, Number(m.d), hour, Number(m.mi), Number(m.s ?? 0), timeZone);
}

function valid(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  timeZone: string,
): Date | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1) return null;
  return localToUtc(y, mo, d, h, mi, s, timeZone);
}

/** What the checks need from one picture. */
export interface ProofClaim {
  claimedAmountMinor: number | null;
  claimedCurrency: string | null;
  transactionId: string | null;
  paidAt: Date | null;
  /** The sender is known and matches, or null when unknown. No table of known wallet numbers exists yet, so a picture always gives null. */
  senderMatches: boolean | null;
  extractionConfidence: ExtractionConfidence;
}

/** The part of a stored picture reading (`message_media.analysis`, phase 32B) that a proof needs. */
export interface StoredPaymentReading {
  kind: string;
  confidence_milli: number;
  legible: boolean;
  amount_minor: number | null;
  payment: { currency: string | null; transaction_id: string | null; paid_at_text: string | null };
}

const textOrNull = (v: unknown): string | null =>
  typeof v === "string" && v.length <= 200 ? v : null;
/**
 * Reads the stored reading of a picture back, strictly: the worker wrote it, but a row can be old or edited. A missing or odd field becomes null (and the
 * checks flag it); a value that is not a reading at all gives null for the whole thing. The amount must be a safe whole number of minor units.
 */
export function readStoredPayment(value: unknown): StoredPaymentReading | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v["kind"] !== "string") return null;
  const pay =
    typeof v["payment"] === "object" && v["payment"] !== null && !Array.isArray(v["payment"])
      ? (v["payment"] as Record<string, unknown>)
      : {};
  const amount = v["amount_minor"];
  return {
    kind: v["kind"],
    confidence_milli: typeof v["confidence_milli"] === "number" ? v["confidence_milli"] : 0,
    legible: v["legible"] === true,
    amount_minor:
      typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0 ? amount : null,
    payment: {
      currency: textOrNull(pay["currency"]),
      transaction_id: textOrNull(pay["transaction_id"]),
      paid_at_text: textOrNull(pay["paid_at_text"]),
    },
  };
}

/** A stored reading as a proof claim; null unless the picture was classified as a payment screenshot. */
export function claimFromReading(a: StoredPaymentReading, timeZone: string): ProofClaim | null {
  if (a.kind !== "payment_screenshot") return null;
  return {
    claimedAmountMinor: a.amount_minor,
    claimedCurrency: normalizeCurrency(a.payment.currency),
    transactionId: normalizeReference(a.payment.transaction_id),
    paidAt: parseReceiptTime(a.payment.paid_at_text, timeZone),
    senderMatches: null,
    extractionConfidence: confidenceBand(a.confidence_milli, a.legible),
  };
}
