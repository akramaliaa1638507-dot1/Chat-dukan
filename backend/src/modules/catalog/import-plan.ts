import {
  IMPORT_COLUMNS,
  IMPORT_LIMITS,
  SKU_PATTERN,
  majorTextToMinor,
  normalizeAttributes,
  parseAttributeText,
  parseQuantityText,
  productKey,
  validateAttributes,
} from "@chatdukan/shared";
import type {
  AttributeDef,
  AttributeValues,
  ImportError,
  ImportRow,
  TrackingMode,
} from "@chatdukan/shared";
import type { UnitRow } from "./repo.js";
import { checkQuantityRules } from "./validators.js";

/**
 * The checking half of the bulk import (phase 14): turns the rows of ONE batch into products to create and a list of
 * problems. Pure: no database, no clock. A product whose rows have any problem is rejected as a whole (never half a product).
 * Problem messages never repeat what was typed in a cell.
 */
export interface PlannedVariant {
  name: string;
  sku: string | null;
  price_minor: number;
  unit_code: string;
  quantity_step: number;
  min_quantity: number;
  tracking: TrackingMode;
  attributes: AttributeValues;
  row: number;
}

export interface PlannedProduct {
  name: string;
  description: string | null;
  attributes: AttributeValues;
  variants: PlannedVariant[];
  rows: number[];
}

export interface PlanInput {
  rows: readonly ImportRow[];
  defs: readonly AttributeDef[];
  category: { default_unit: string; default_tracking: TrackingMode };
  units: ReadonlyMap<string, UnitRow>;
  currency: string;
  /** true when the products will be offered (all required attributes must be present). */
  strict: boolean;
}

export interface RejectedGroup {
  name: string;
  rows: number[];
}

export interface Plan {
  accepted: PlannedProduct[];
  rejected: RejectedGroup[];
  errors: ImportError[];
}

const FIXED = new Set<string>(IMPORT_COLUMNS);
const err = (row: number, code: string, message: string, column?: string): ImportError => ({
  row,
  code,
  message,
  ...(column ? { column } : {}),
});

/** Typed values of attribute texts. Texts that cannot be read stay as text; the checks that follow report them. */
function typedAttrs(
  defs: readonly AttributeDef[],
  texts: Record<string, string>,
): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(texts).map(([k, t]) => {
      const def = defs.find((d) => d.key === k);
      const p = def ? parseAttributeText(def, t) : { ok: false as const };
      return [k, p.ok && p.value !== undefined ? p.value : t];
    }),
  );
}

/** Attribute error paths look like "attributes.size" or "attributes"; the column is the last part. */
function columnOf(path: string): string | undefined {
  const last = path.split(".").pop();
  return last && last !== "attributes" ? last : undefined;
}

function planGroup(
  key: string,
  rows: readonly ImportRow[],
  input: PlanInput,
): { product: PlannedProduct | null; errors: ImportError[]; name: string } {
  const errors: ImportError[] = [];
  const first = rows[0] as ImportRow;
  const name = (first.cells["product_name"] ?? "").trim();
  if (name === "" || key.startsWith("\u0000")) {
    return {
      product: null,
      name: "",
      errors: [err(first.row, "missing_product_name", "Product name is empty", "product_name")],
    };
  }
  if (name.length > 200)
    errors.push(
      err(
        first.row,
        "invalid_product_name",
        "Product name is longer than 200 characters",
        "product_name",
      ),
    );
  if (rows.length > IMPORT_LIMITS.maxVariantsPerProduct) {
    errors.push(
      err(
        (rows[IMPORT_LIMITS.maxVariantsPerProduct] as ImportRow).row,
        "too_many_variants",
        `A product can have at most ${IMPORT_LIMITS.maxVariantsPerProduct} variants in an import`,
      ),
    );
  }

  const productAttrs: Record<string, string> = {};
  let description: string | null = null;
  const variants: PlannedVariant[] = [];

  for (const r of rows) {
    const c = r.cells;
    // Product level values: the first row sets them, a later row may repeat them but not change them.
    const desc = c["description"];
    if (desc !== undefined) {
      if (description === null) description = desc;
      else if (description !== desc)
        errors.push(
          err(
            r.row,
            "conflicting_product_value",
            "Description differs from the first row of this product",
            "description",
          ),
        );
    }
    const variantAttrTexts: Record<string, string> = {};
    for (const [col, text] of Object.entries(c)) {
      if (FIXED.has(col)) continue;
      const def = input.defs.find((d) => d.key === col);
      if (!def) {
        errors.push(err(r.row, "unknown_column", "Not an attribute of this category", col));
        continue;
      }
      const parsed = parseAttributeText(def, text);
      if (!parsed.ok) {
        errors.push(
          err(r.row, "invalid_attribute_value", "Value does not fit the attribute type", col),
        );
        continue;
      }
      if (def.level === "product") {
        if (productAttrs[col] === undefined) productAttrs[col] = text;
        else if (productAttrs[col] !== text)
          errors.push(
            err(
              r.row,
              "conflicting_product_value",
              "Differs from the first row of this product",
              col,
            ),
          );
      } else variantAttrTexts[col] = text;
    }

    const price = c["price"] !== undefined ? majorTextToMinor(c["price"], input.currency) : null;
    if (price === null)
      errors.push(
        err(
          r.row,
          c["price"] === undefined ? "missing_price" : "invalid_price",
          c["price"] === undefined ? "Price is empty" : "Price is not a valid amount",
          "price",
        ),
      );

    const step = c["quantity_step"] !== undefined ? parseQuantityText(c["quantity_step"]) : 1;
    if (step === null)
      errors.push(
        err(
          r.row,
          "invalid_quantity_step",
          "Not a valid quantity (up to 4 decimals, above 0)",
          "quantity_step",
        ),
      );
    const min = c["min_quantity"] !== undefined ? parseQuantityText(c["min_quantity"]) : step;
    if (min === null && c["min_quantity"] !== undefined)
      errors.push(
        err(
          r.row,
          "invalid_min_quantity",
          "Not a valid quantity (up to 4 decimals, above 0)",
          "min_quantity",
        ),
      );

    const sku = c["sku"];
    if (sku !== undefined && !SKU_PATTERN.test(sku))
      errors.push(
        err(
          r.row,
          "invalid_sku",
          "SKU may use letters, digits, dot, underscore and hyphen (up to 64)",
          "sku",
        ),
      );

    const variantName = (c["variant_name"] ?? (rows.length === 1 ? "Standard" : "")).trim();
    if (variantName === "")
      errors.push(
        err(
          r.row,
          "missing_variant_name",
          "Variant name is empty and the product has several rows",
          "variant_name",
        ),
      );
    else if (variantName.length > 120)
      errors.push(
        err(
          r.row,
          "invalid_variant_name",
          "Variant name is longer than 120 characters",
          "variant_name",
        ),
      );

    const unitCode = c["unit"] ?? input.category.default_unit;
    if (price !== null && step !== null && min !== null) {
      for (const e of checkQuantityRules(input.units.get(unitCode) ?? null, step, min)) {
        errors.push(
          err(
            r.row,
            "invalid_quantity",
            e.message,
            columnOf(e.path) === "unit_code" ? "unit" : columnOf(e.path),
          ),
        );
      }
      for (const e of validateAttributes(
        input.defs,
        "variant",
        typedAttrs(input.defs, variantAttrTexts),
        { strict: input.strict },
      )) {
        errors.push(err(r.row, "invalid_attribute", e.message, columnOf(e.path)));
      }
      variants.push({
        name: variantName,
        sku: sku ?? null,
        price_minor: price,
        unit_code: unitCode,
        quantity_step: step,
        min_quantity: min,
        tracking: input.category.default_tracking,
        attributes: normalizeAttributes(typedAttrs(input.defs, variantAttrTexts)),
        row: r.row,
      });
    }
  }

  const typedProductAttrs = typedAttrs(input.defs, productAttrs);
  for (const e of validateAttributes(input.defs, "product", typedProductAttrs, {
    strict: input.strict,
  })) {
    errors.push(err(first.row, "invalid_attribute", e.message, columnOf(e.path)));
  }

  if (errors.length > 0) return { product: null, name, errors };
  return {
    name,
    errors,
    product: {
      name,
      description,
      attributes: normalizeAttributes(typedProductAttrs),
      variants,
      rows: rows.map((r) => r.row),
    },
  };
}

/**
 * Groups the rows by product, checks every group and rejects a group with any problem. A SKU used twice in the batch rejects
 * the group of the later row. (SKUs that already exist in the shop and the product limit are checked by the service, which
 * can read the database.)
 */
export function planImport(input: PlanInput): Plan {
  const groups = new Map<string, ImportRow[]>();
  for (const r of input.rows) {
    const k = productKey(r.cells, r.row);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const accepted: PlannedProduct[] = [];
  const rejected: RejectedGroup[] = [];
  const errors: ImportError[] = [];
  const skusSeen = new Set<string>();

  for (const [key, rows] of groups) {
    const { product, errors: groupErrors, name } = planGroup(key, rows, input);
    const all = [...groupErrors];
    if (product) {
      const mine = new Set<string>();
      for (const v of product.variants) {
        if (v.sku === null) continue;
        const lower = v.sku.toLowerCase();
        if (skusSeen.has(lower) || mine.has(lower))
          all.push(
            err(v.row, "duplicate_sku_in_file", "This SKU is used twice in the file", "sku"),
          );
        mine.add(lower);
      }
    }
    if (product && all.length === 0) {
      for (const v of product.variants) if (v.sku !== null) skusSeen.add(v.sku.toLowerCase());
      accepted.push(product);
    } else {
      rejected.push({ name, rows: rows.map((r) => r.row) });
      errors.push(...all);
    }
  }
  errors.sort((a, b) => a.row - b.row);
  return { accepted, rejected, errors };
}
