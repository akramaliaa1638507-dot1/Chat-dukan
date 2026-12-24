import { formatMoney } from "../registry/money.js";
import { majorTextToMinor, minorToMajorText } from "../onboarding/amount.js";
import type {
  CreateProductRequest,
  ProductSummary,
  UpdateVariantRequest,
  Variant,
  VariantInput,
} from "../schemas/catalog.js";
import type { AttributeDef, AttributeValue, AttributeValues } from "./attributes.js";

/**
 * Pure helpers for the product screens (web and mobile share them): text typed in boxes becomes a request body, and a
 * saved variant becomes text for editing. The server still validates everything; this only turns text into the right types
 * and tells the screen WHICH field to mark.
 */
export interface VariantDraft {
  name: string;
  sku: string;
  /** Price of ONE unit in whole currency units, as typed ("250" or "250.50"). */
  priceText: string;
  unitCode: string;
  stepText: string;
  minText: string;
  /** Attribute values as typed, by attribute key. */
  attributes: Record<string, string>;
}

export const emptyVariantDraft = (unitCode = "piece"): VariantDraft => ({
  name: "",
  sku: "",
  priceText: "",
  unitCode,
  stepText: "1",
  minText: "1",
  attributes: {},
});

export type FormResult<T> = { ok: true; value: T } | { ok: false; field: string };

/** Up to four decimals, greater than zero, like the database column. */
export function parseQuantityText(text: string): number | null {
  const m = /^(\d{1,6})(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!m) return null;
  const n = Number(`${m[1]}${m[2] ? `.${m[2]}` : ""}`);
  return n > 0 ? n : null;
}

export function parseAttributeText(
  def: AttributeDef,
  text: string,
): { ok: true; value: AttributeValue | undefined } | { ok: false } {
  const v = text.trim();
  if (v === "") return { ok: true, value: undefined };
  switch (def.value_type) {
    case "integer":
      return /^-?\d{1,12}$/.test(v) ? { ok: true, value: Number(v) } : { ok: false };
    case "decimal":
      return /^-?\d{1,12}(\.\d{1,6})?$/.test(v) ? { ok: true, value: Number(v) } : { ok: false };
    case "boolean":
      return v === "true" || v === "false" ? { ok: true, value: v === "true" } : { ok: false };
    default:
      return { ok: true, value: v };
  }
}

/** Typed attribute texts of one level to values. Empty boxes are left out. The first unreadable box names the field. */
export function attributesFromTexts(
  defs: readonly AttributeDef[],
  level: "product" | "variant",
  texts: Record<string, string>,
): FormResult<AttributeValues> {
  const out: AttributeValues = {};
  for (const def of defs.filter((d) => d.level === level)) {
    const r = parseAttributeText(def, texts[def.key] ?? "");
    if (!r.ok) return { ok: false, field: `attributes.${def.key}` };
    if (r.value !== undefined) out[def.key] = r.value;
  }
  return { ok: true, value: out };
}

export function variantDraftToInput(
  d: VariantDraft,
  defs: readonly AttributeDef[],
  currency: string,
): FormResult<VariantInput> {
  if (d.name.trim() === "") return { ok: false, field: "name" };
  const price = majorTextToMinor(d.priceText, currency);
  if (price === null) return { ok: false, field: "price" };
  const step = parseQuantityText(d.stepText);
  if (step === null) return { ok: false, field: "quantity_step" };
  const min = parseQuantityText(d.minText);
  if (min === null) return { ok: false, field: "min_quantity" };
  const attrs = attributesFromTexts(defs, "variant", d.attributes);
  if (!attrs.ok) return attrs;
  return {
    ok: true,
    value: {
      name: d.name.trim(),
      ...(d.sku.trim() !== "" ? { sku: d.sku.trim() } : {}),
      price_minor: price,
      unit_code: d.unitCode,
      quantity_step: step,
      min_quantity: min,
      attributes: attrs.value,
    },
  };
}

export interface ProductDraft {
  name: string;
  description: string;
  categoryKey: string;
  status: "draft" | "active";
  attributes: Record<string, string>;
  variants: VariantDraft[];
}

export function productDraftToRequest(
  d: ProductDraft,
  defs: readonly AttributeDef[],
  currency: string,
): FormResult<CreateProductRequest> {
  if (d.name.trim() === "") return { ok: false, field: "name" };
  const attrs = attributesFromTexts(defs, "product", d.attributes);
  if (!attrs.ok) return attrs;
  const variants: VariantInput[] = [];
  for (const [i, v] of d.variants.entries()) {
    const r = variantDraftToInput(v, defs, currency);
    if (!r.ok) return { ok: false, field: `variants.${i}.${r.field}` };
    variants.push(r.value);
  }
  return {
    ok: true,
    value: {
      name: d.name.trim(),
      ...(d.description.trim() !== "" ? { description: d.description.trim() } : {}),
      category_key: d.categoryKey,
      status: d.status,
      attributes: attrs.value,
      variants,
    },
  };
}

export function variantToDraft(v: Variant): VariantDraft {
  return {
    name: v.name,
    sku: v.sku ?? "",
    priceText: minorToMajorText(v.price_minor, v.currency),
    unitCode: v.unit_code,
    stepText: String(v.quantity_step),
    minText: String(v.min_quantity),
    attributes: Object.fromEntries(
      Object.entries(v.attributes).map(([k, val]) => [k, String(val)]),
    ),
  };
}

/** Only what changed, as a PATCH body. Null when nothing changed. */
export function variantDraftToPatch(
  d: VariantDraft,
  v: Variant,
  defs: readonly AttributeDef[],
  currency: string,
): FormResult<UpdateVariantRequest | null> {
  const r = variantDraftToInput(d, defs, currency);
  if (!r.ok) return r;
  const x = r.value;
  const patch: UpdateVariantRequest = {};
  if (x.name !== v.name) patch.name = x.name;
  if ((x.sku ?? null) !== v.sku) patch.sku = x.sku ?? null;
  if (x.price_minor !== v.price_minor) patch.price_minor = x.price_minor;
  if (x.unit_code !== v.unit_code) patch.unit_code = x.unit_code as string;
  if (x.quantity_step !== v.quantity_step) patch.quantity_step = x.quantity_step as number;
  if (x.min_quantity !== v.min_quantity) patch.min_quantity = x.min_quantity as number;
  if (JSON.stringify(sortKeys(x.attributes ?? {})) !== JSON.stringify(sortKeys(v.attributes)))
    patch.attributes = x.attributes ?? {};
  return { ok: true, value: Object.keys(patch).length > 0 ? patch : null };
}

function sortKeys(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
}

/** "Rs 250.00" or "Rs 250.00 - Rs 400.00"; empty when the product has no active variant. Display only. */
export function priceRangeText(
  p: Pick<ProductSummary, "price_min_minor" | "price_max_minor" | "currency">,
  locale: string,
): string {
  if (p.price_min_minor === null || p.price_max_minor === null) return "";
  const lo = formatMoney({ amount_minor: p.price_min_minor, currency: p.currency }, locale);
  if (p.price_min_minor === p.price_max_minor) return lo;
  return `${lo} - ${formatMoney({ amount_minor: p.price_max_minor, currency: p.currency }, locale)}`;
}
