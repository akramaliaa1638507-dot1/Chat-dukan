import { normalizeAttributes, validateAttributes } from "@chatdukan/shared";
import type { AttributeDef, AttributeError, TrackingMode } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CatalogRegistryRepo, CategoryRow, UnitRow } from "./repo.js";

// Validation shared by the catalog service (one product at a time) and the import service (many products in one
// transaction). Moved here unchanged from service.ts in phase 14 so there is ONE definition of "a valid variant".

const SCALE = 10_000;
const scaled = (n: number): number => Math.round(n * SCALE);

export function fail(errors: AttributeError[]): never {
  throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, errors);
}

/** Unit, step and minimum of one variant, checked together. Returns the errors (empty when fine). */
export function checkQuantityRules(
  unit: UnitRow | null,
  step: number,
  min: number,
  prefix = "",
): AttributeError[] {
  const p = prefix ? `${prefix}.` : "";
  if (!unit) return [{ path: `${p}unit_code`, message: "Unknown unit" }];
  const errors: AttributeError[] = [];
  if (!unit.allows_fraction) {
    if (!Number.isInteger(step))
      errors.push({
        path: `${p}quantity_step`,
        message: `${unit.name} is sold in whole numbers only`,
      });
    if (!Number.isInteger(min))
      errors.push({
        path: `${p}min_quantity`,
        message: `${unit.name} is sold in whole numbers only`,
      });
  }
  if (scaled(min) % scaled(step) !== 0)
    errors.push({ path: `${p}min_quantity`, message: "Minimum must be a multiple of the step" });
  return errors;
}

export interface Resolved {
  category: CategoryRow;
  defs: AttributeDef[];
}

export interface VariantInputLike {
  name: string;
  sku?: string | null | undefined;
  price_minor: number;
  unit_code?: string | undefined;
  quantity_step?: number | undefined;
  min_quantity?: number | undefined;
  tracking?: TrackingMode | undefined;
  attributes?: Record<string, unknown> | undefined;
}

export function createCatalogValidators(registry: CatalogRegistryRepo) {
  async function resolveCategory(
    q: Queryable,
    key: string,
    path = "category_key",
  ): Promise<Resolved> {
    const category = await registry.getCategory(q, key);
    if (!category || category.status !== "active") fail([{ path, message: "Unknown category" }]);
    return { category, defs: await registry.attributeDefs(q, key) };
  }

  /** Fills the defaults of a variant from its category, then checks unit rules and attributes. */
  async function prepareVariant(
    q: Queryable,
    r: Resolved,
    input: VariantInputLike,
    strict: boolean,
    prefix: string,
  ) {
    const unitCode = input.unit_code ?? r.category.default_unit;
    const step = input.quantity_step ?? 1;
    const min = input.min_quantity ?? step;
    const errors = [
      ...checkQuantityRules(await registry.getUnit(q, unitCode), step, min, prefix),
      ...validateAttributes(r.defs, "variant", input.attributes ?? {}, {
        strict,
        pathPrefix: prefix ? `${prefix}.attributes` : "attributes",
      }),
    ];
    if (errors.length > 0) fail(errors);
    return {
      name: input.name,
      sku: input.sku ?? null,
      price_minor: input.price_minor,
      unit_code: unitCode,
      quantity_step: step,
      min_quantity: min,
      tracking: input.tracking ?? r.category.default_tracking,
      attributes: normalizeAttributes(input.attributes ?? {}),
    };
  }

  return { resolveCategory, prepareVariant };
}
