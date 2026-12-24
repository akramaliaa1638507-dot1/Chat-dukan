/**
 * The rules for the text of one memory item of the merchant assistant (phase 33B-3c, docs/05 section 10). Pure, no dependencies, so the API,
 * the screens and the tests use the SAME check. Memory holds short business facts. It must not hold customer personal data, message text,
 * payment details or credentials; this check is a safety net for the obvious cases, not a guarantee. Migration 35 repeats the three
 * pattern rules as check constraints (`MEMORY_EMAIL`, `MEMORY_LONG_NUMBER` and `MEMORY_SECRET` have the same meaning as the SQL).
 */
export const MEMORY_LIMITS = {
  minTextLength: 3,
  maxTextLength: 500,
  maxItems: 100,
  defaultMonths: 12,
  maxMonths: 24,
  purgeAfterDays: 90,
} as const;
export const MEMORY_KINDS = ["merchant_preference", "business_fact", "operating_note"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** An email address. */
export const MEMORY_EMAIL = /[^\s@]+@[^\s@]+\.[A-Za-z]{2,}/;
/** The separators removed before looking for a long number (a phone number, a card or an account number). */
export const MEMORY_NUMBER_SEPARATORS = /[-. ()+]/g;
/** 9 or more digits in a row (Latin, Arabic-Indic or Persian digits), after the separators are removed. */
export const MEMORY_LONG_NUMBER = /[0-9٠-٩۰-۹]{9,}/;
/** A token that looks like a key or a password: 32 or more letters, digits, underscores or dashes in a row. */
export const MEMORY_SECRET = /[A-Za-z0-9_-]{32,}/;

export type MemoryTextProblem =
  "too_short" | "too_long" | "looks_like_email" | "looks_like_number" | "looks_like_secret";
export type MemoryTextCheck =
  { ok: true; text: string } | { ok: false; problem: MemoryTextProblem };

/** The text as it is stored: trimmed, every run of white space (a new line too) becomes one space. */
export function normalizeMemoryText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Pure. Checks and normalizes the text of one memory item. The first problem found is returned. */
export function checkMemoryText(raw: string): MemoryTextCheck {
  const text = normalizeMemoryText(raw);
  if (text.length < MEMORY_LIMITS.minTextLength) return { ok: false, problem: "too_short" };
  if (text.length > MEMORY_LIMITS.maxTextLength) return { ok: false, problem: "too_long" };
  if (MEMORY_EMAIL.test(text)) return { ok: false, problem: "looks_like_email" };
  if (MEMORY_LONG_NUMBER.test(text.replace(MEMORY_NUMBER_SEPARATORS, "")))
    return { ok: false, problem: "looks_like_number" };
  if (MEMORY_SECRET.test(text)) return { ok: false, problem: "looks_like_secret" };
  return { ok: true, text };
}
