import { getCurrency } from "../registry/currencies.js";

/** Whole units typed by a person ("5000" or "5000.50") to minor units. Null when the text is not a plain positive amount. */
export function majorTextToMinor(text: string, currencyCode: string): number | null {
  const currency = getCurrency(currencyCode);
  if (!currency) return null;
  const trimmed = text.trim();
  const m = /^(\d{1,12})(?:\.(\d+))?$/.exec(trimmed);
  if (!m) return null;
  const fraction = m[2] ?? "";
  if (fraction.length > currency.minorUnit) return null;
  const minor =
    Number(m[1]) * 10 ** currency.minorUnit +
    Number(fraction.padEnd(currency.minorUnit, "0") || "0");
  return Number.isSafeInteger(minor) && minor > 0 ? minor : null;
}

/** Minor units to the text shown in an input box (no thousand separators, so it can be edited and read back). */
export function minorToMajorText(minor: number, currencyCode: string): string {
  const currency = getCurrency(currencyCode);
  if (!currency || currency.minorUnit === 0) return String(minor);
  const base = 10 ** currency.minorUnit;
  const whole = Math.floor(minor / base);
  const frac = String(minor % base)
    .padStart(currency.minorUnit, "0")
    .replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}
