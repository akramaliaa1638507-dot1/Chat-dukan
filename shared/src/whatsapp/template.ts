/**
 * WhatsApp message templates (phase 22D): the rules the web form, the server and the worker share. A template body holds placeholders
 * {{1}}, {{2}} ... that are filled with values when it is sent. Meta's own rules (for example that a placeholder may not start or end the
 * text) are NOT repeated here: Meta refuses such a template and the screen shows that refusal (brief item 218).
 */
export const TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,100}$/;
export const TEMPLATE_LANGUAGE_PATTERN = /^[a-z]{2,3}(_[A-Z]{2})?$/;
export const TEMPLATE_BODY_MAX = 1024;
export const TEMPLATE_VALUE_MAX = 200;
export const TEMPLATE_MAX_VARIABLES = 10;

const PLACEHOLDER = /\{\{([0-9]{1,2})\}\}/g;

/**
 * How many variables the body has, or null when its placeholders are not exactly {{1}} to {{n}} (every number from 1 to n appears, the
 * first appearances come in order, n is at most 10) or when it holds a stray "{{" or "}}". A body without placeholders gives 0.
 */
export function templateVariableCount(body: string): number | null {
  if (body.replace(PLACEHOLDER, "").match(/\{\{|\}\}/)) return null;
  const firstSeen: number[] = [];
  for (const m of body.matchAll(PLACEHOLDER)) {
    const n = Number(m[1]);
    if (!firstSeen.includes(n)) firstSeen.push(n);
  }
  if (firstSeen.length > TEMPLATE_MAX_VARIABLES) return null;
  return firstSeen.every((n, i) => n === i + 1) ? firstSeen.length : null;
}

/** The text the customer sees: every {{k}} replaced by the k-th value (an empty string when missing). */
export function renderTemplate(body: string, values: readonly string[]): string {
  return body.replace(PLACEHOLDER, (_all, k: string) => values[Number(k) - 1] ?? "");
}
