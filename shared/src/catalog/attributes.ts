/**
 * Runtime validation of category attributes (phase 13, rule A). The definitions are DATA (tables catalog_categories and
 * catalog_attribute_defs); this one pure function checks the values of a product or a variant against them. A new business
 * category therefore needs rows, not code. Used by the backend service; the screens use the same definitions to draw fields.
 */
export const ATTRIBUTE_TYPES = ["text", "integer", "decimal", "boolean", "enum", "date"] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];
export type AttributeLevel = "product" | "variant";

export interface AttributeConstraints {
  min?: number;
  max?: number;
  max_length?: number;
  /** Decimal places allowed for `decimal` (default 4). */
  decimals?: number;
  options?: string[];
  /** The stored JSON may carry other keys; they are passed through untouched (the response schema allows them). */
  [key: string]: unknown;
}

export interface AttributeDef {
  key: string;
  level: AttributeLevel;
  value_type: AttributeType;
  labels: Record<string, string>;
  required: boolean;
  constraints: AttributeConstraints;
  position: number;
}

export type AttributeValue = string | number | boolean;
export type AttributeValues = Record<string, AttributeValue>;

export interface AttributeError {
  path: string;
  message: string;
}

export const DEFAULT_TEXT_MAX = 200;
export const MAX_ATTRIBUTE_KEYS = 40;

function isRealDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(text);
}

function decimalsOf(n: number): number {
  const text = String(n);
  if (text.includes("e")) return 99;
  const i = text.indexOf(".");
  return i === -1 ? 0 : text.length - i - 1;
}

function checkValue(def: AttributeDef, value: unknown): string | null {
  const c = def.constraints;
  switch (def.value_type) {
    case "text": {
      if (typeof value !== "string") return "must be text";
      const v = value.trim();
      if (v.length === 0) return "must not be empty";
      if (v.length > (c.max_length ?? DEFAULT_TEXT_MAX))
        return `must be at most ${c.max_length ?? DEFAULT_TEXT_MAX} characters`;
      return null;
    }
    case "integer": {
      if (typeof value !== "number" || !Number.isInteger(value)) return "must be a whole number";
      if (c.min !== undefined && value < c.min) return `must be at least ${c.min}`;
      if (c.max !== undefined && value > c.max) return `must be at most ${c.max}`;
      return null;
    }
    case "decimal": {
      if (typeof value !== "number" || !Number.isFinite(value)) return "must be a number";
      if (decimalsOf(value) > (c.decimals ?? 4)) return `at most ${c.decimals ?? 4} decimal places`;
      if (c.min !== undefined && value < c.min) return `must be at least ${c.min}`;
      if (c.max !== undefined && value > c.max) return `must be at most ${c.max}`;
      return null;
    }
    case "boolean":
      return typeof value === "boolean" ? null : "must be true or false";
    case "enum":
      return typeof value === "string" && (c.options ?? []).includes(value)
        ? null
        : "is not one of the allowed options";
    case "date":
      return typeof value === "string" && isRealDate(value)
        ? null
        : "must be a date like 2026-11-30";
  }
}

/**
 * Checks `values` against the definitions of ONE level. Unknown keys are refused (a typo must not be stored silently).
 * Required attributes are enforced only when `strict` is true (the product is going to be offered to customers); a draft
 * may be incomplete. Text values are trimmed by `normalizeAttributes` before they are stored.
 */
export function validateAttributes(
  defs: readonly AttributeDef[],
  level: AttributeLevel,
  values: Record<string, unknown>,
  options: { strict: boolean; pathPrefix?: string },
): AttributeError[] {
  const prefix = options.pathPrefix ?? "attributes";
  const errors: AttributeError[] = [];
  const mine = new Map(defs.filter((d) => d.level === level).map((d) => [d.key, d]));
  const keys = Object.keys(values);
  if (keys.length > MAX_ATTRIBUTE_KEYS)
    errors.push({ path: prefix, message: `at most ${MAX_ATTRIBUTE_KEYS} attributes` });
  for (const key of keys) {
    const def = mine.get(key);
    if (!def) {
      errors.push({
        path: `${prefix}.${key}`,
        message: "is not an attribute of this category at this level",
      });
      continue;
    }
    const problem = checkValue(def, values[key]);
    if (problem) errors.push({ path: `${prefix}.${key}`, message: problem });
  }
  if (options.strict) {
    for (const def of mine.values()) {
      if (def.required && values[def.key] === undefined)
        errors.push({ path: `${prefix}.${def.key}`, message: "is required" });
    }
  }
  return errors;
}

/** Trims text values. Call after a successful validation, before storing. */
export function normalizeAttributes(values: Record<string, unknown>): AttributeValues {
  const out: AttributeValues = {};
  for (const [k, v] of Object.entries(values)) {
    if (typeof v === "string") out[k] = v.trim();
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

/** A name for a label map in the person's language, falling back to English, then to the key. */
export function labelFor(
  labels: Record<string, string>,
  language: string,
  fallback: string,
): string {
  return labels[language] ?? labels["en"] ?? fallback;
}
