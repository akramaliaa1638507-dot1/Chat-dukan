import type {
  AttributeDef,
  AttributeValues,
  ProductStatus,
  TrackingMode,
  VariantStatus,
} from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";

export class SkuTakenError extends Error {
  constructor() {
    super("this SKU is already used in the shop");
    this.name = "SkuTakenError";
  }
}

export interface ProductRow {
  id: string;
  name: string;
  description: string | null;
  category_key: string;
  attributes: AttributeValues;
  status: ProductStatus;
  created_at: string;
  updated_at: string;
}

export interface VariantRow {
  id: string;
  product_id: string;
  name: string;
  sku: string | null;
  price_minor: number;
  unit_code: string;
  quantity_step: number;
  min_quantity: number;
  tracking: TrackingMode;
  attributes: AttributeValues;
  status: VariantStatus;
  position: number;
}

export interface SummaryRow {
  id: string;
  name: string;
  category_key: string;
  status: ProductStatus;
  active_variant_count: number;
  price_min_minor: number | null;
  price_max_minor: number | null;
  updated_at: string;
}

export interface ListFilter {
  status?: ProductStatus;
  categoryKey?: string;
  search?: string;
  limit: number;
  offset: number;
}

export interface NewProduct {
  name: string;
  description: string | null;
  categoryKey: string;
  attributes: AttributeValues;
  status: ProductStatus;
}
export type ProductPatch = Partial<{
  name: string;
  description: string | null;
  category_key: string;
  attributes: AttributeValues;
  status: ProductStatus;
}>;

export interface NewVariant {
  name: string;
  sku: string | null;
  price_minor: number;
  unit_code: string;
  quantity_step: number;
  min_quantity: number;
  tracking: TrackingMode;
  attributes: AttributeValues;
  position: number;
}
export type VariantPatch = Partial<Omit<NewVariant, "position"> & { status: VariantStatus }>;

/** Storage for the catalog of ONE shop. Every function runs on the Queryable of an open shop transaction (row level security on). */
export interface CatalogRepo {
  listProducts(
    q: Queryable,
    shopId: string,
    f: ListFilter,
  ): Promise<{ rows: SummaryRow[]; total: number }>;
  /** Products that are not archived (the per shop limit counts these). */
  countOpenProducts(q: Queryable, shopId: string): Promise<number>;
  insertProduct(q: Queryable, shopId: string, userId: string, p: NewProduct): Promise<ProductRow>;
  getProduct(q: Queryable, shopId: string, productId: string): Promise<ProductRow | null>;
  /** Reads the product and locks its row until the transaction ends, so two changes to one product run one after the other. */
  lockProduct(q: Queryable, shopId: string, productId: string): Promise<ProductRow | null>;
  updateProduct(
    q: Queryable,
    shopId: string,
    userId: string,
    productId: string,
    patch: ProductPatch,
  ): Promise<ProductRow>;
  listVariants(q: Queryable, shopId: string, productId: string): Promise<VariantRow[]>;
  insertVariant(
    q: Queryable,
    shopId: string,
    userId: string,
    productId: string,
    v: NewVariant,
  ): Promise<VariantRow>;
  updateVariant(
    q: Queryable,
    shopId: string,
    userId: string,
    productId: string,
    variantId: string,
    patch: VariantPatch,
  ): Promise<VariantRow | null>;
  /** Which of these SKUs (compared in lower case) already exist in the shop, archived variants included. Used by the import. */
  findExistingSkus(
    q: Queryable,
    shopId: string,
    skusLower: readonly string[],
  ): Promise<Set<string>>;
}

// ---------------------------------------------------------------- reference data (same for every shop)

export interface CategoryRow {
  key: string;
  parent_key: string | null;
  labels: Record<string, string>;
  default_unit: string;
  default_tracking: TrackingMode;
  status: "active" | "disabled";
}
export interface UnitRow {
  code: string;
  kind: "count" | "weight" | "volume" | "length";
  allows_fraction: boolean;
  name: string;
}

export interface CatalogRegistryRepo {
  listUnits(q: Queryable): Promise<UnitRow[]>;
  getUnit(q: Queryable, code: string): Promise<UnitRow | null>;
  listCategories(
    q: Queryable,
    f: { search?: string; parentKey?: string; limit: number; offset: number },
  ): Promise<{ rows: CategoryRow[]; total: number }>;
  getCategory(q: Queryable, key: string): Promise<CategoryRow | null>;
  /** Definitions of the category AND of its parents (nearest category wins for the same key), active ones only. */
  attributeDefs(q: Queryable, key: string): Promise<AttributeDef[]>;
}

function code(err: unknown): { code?: string; constraint?: string } {
  return typeof err === "object" && err !== null
    ? (err as { code?: string; constraint?: string })
    : {};
}
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

const PRODUCT_COLS =
  "id, name, description, category_key, attributes, status, created_at, updated_at";
const VARIANT_COLS =
  "id, product_id, name, sku, price_minor, unit_code, quantity_step, min_quantity, tracking, attributes, status, position";

interface ProductDb {
  id: string;
  name: string;
  description: string | null;
  category_key: string;
  attributes: AttributeValues;
  status: ProductStatus;
  created_at: Date | string;
  updated_at: Date | string;
}
interface VariantDb {
  id: string;
  product_id: string;
  name: string;
  sku: string | null;
  price_minor: string | number;
  unit_code: string;
  quantity_step: string | number;
  min_quantity: string | number;
  tracking: TrackingMode;
  attributes: AttributeValues;
  status: VariantStatus;
  position: number;
}
const toProduct = (r: ProductDb): ProductRow => ({
  ...r,
  created_at: iso(r.created_at),
  updated_at: iso(r.updated_at),
});
const toVariant = (r: VariantDb): VariantRow => ({
  ...r,
  price_minor: Number(r.price_minor),
  quantity_step: Number(r.quantity_step),
  min_quantity: Number(r.min_quantity),
});

/** `ilike` pattern for a typed search: the characters that mean something to LIKE are escaped. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Builds "col = $n, ..." from a patch. Column names come from the fixed lists below, never from the client. */
function setClause(
  patch: Record<string, unknown>,
  allowed: readonly string[],
  first: number,
): { sql: string; values: unknown[] } {
  const parts: string[] = [];
  const values: unknown[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (!allowed.includes(k)) throw new Error(`column ${k} cannot be changed`);
    values.push(k === "attributes" ? JSON.stringify(v) : v);
    parts.push(`${k} = $${first + values.length - 1}${k === "attributes" ? "::jsonb" : ""}`);
  }
  return { sql: parts.join(", "), values };
}
const PRODUCT_SETTABLE = ["name", "description", "category_key", "attributes", "status"] as const;
const VARIANT_SETTABLE = [
  "name",
  "sku",
  "price_minor",
  "unit_code",
  "quantity_step",
  "min_quantity",
  "tracking",
  "attributes",
  "status",
] as const;

export const pgCatalogRepo: CatalogRepo = {
  async listProducts(q, shopId, f) {
    const where = ["p.shop_id = $1"];
    const values: unknown[] = [shopId];
    if (f.status) {
      values.push(f.status);
      where.push(`p.status = $${values.length}`);
    }
    if (f.categoryKey) {
      values.push(f.categoryKey);
      where.push(`p.category_key = $${values.length}`);
    }
    if (f.search) {
      values.push(likePattern(f.search));
      where.push(`p.name ilike $${values.length} escape '\\'`);
    }
    const clause = where.join(" and ");
    const total = await q.query<{ n: string }>(
      `select count(*) as n from public.products p where ${clause}`,
      values,
    );
    values.push(f.limit, f.offset);
    const { rows } = await q.query<{
      id: string;
      name: string;
      category_key: string;
      status: ProductStatus;
      active_variant_count: string;
      price_min_minor: string | null;
      price_max_minor: string | null;
      updated_at: Date | string;
    }>(
      `select p.id, p.name, p.category_key, p.status, p.updated_at,
              count(v.id) filter (where v.status = 'active') as active_variant_count,
              min(v.price_minor) filter (where v.status = 'active') as price_min_minor,
              max(v.price_minor) filter (where v.status = 'active') as price_max_minor
         from public.products p
         left join public.product_variants v on v.shop_id = p.shop_id and v.product_id = p.id
        where ${clause}
        group by p.id
        order by p.created_at desc, p.id
        limit $${values.length - 1} offset $${values.length}`,
      values,
    );
    return {
      total: Number(total.rows[0]?.n ?? 0),
      rows: rows.map((r) => ({
        id: r.id,
        name: r.name,
        category_key: r.category_key,
        status: r.status,
        updated_at: iso(r.updated_at),
        active_variant_count: Number(r.active_variant_count),
        price_min_minor: r.price_min_minor === null ? null : Number(r.price_min_minor),
        price_max_minor: r.price_max_minor === null ? null : Number(r.price_max_minor),
      })),
    };
  },

  async countOpenProducts(q, shopId) {
    const { rows } = await q.query<{ n: string }>(
      "select count(*) as n from public.products where shop_id = $1 and status <> 'archived'",
      [shopId],
    );
    return Number(rows[0]?.n ?? 0);
  },

  async insertProduct(q, shopId, userId, p) {
    const { rows } = await q.query<ProductDb>(
      `insert into public.products (shop_id, name, description, category_key, attributes, status, created_by, updated_by)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $7) returning ${PRODUCT_COLS}`,
      [
        shopId,
        p.name,
        p.description,
        p.categoryKey,
        JSON.stringify(p.attributes),
        p.status,
        userId,
      ],
    );
    return toProduct(rows[0] as ProductDb);
  },

  async getProduct(q, shopId, productId) {
    const { rows } = await q.query<ProductDb>(
      `select ${PRODUCT_COLS} from public.products where shop_id = $1 and id = $2`,
      [shopId, productId],
    );
    return rows[0] ? toProduct(rows[0]) : null;
  },

  async lockProduct(q, shopId, productId) {
    const { rows } = await q.query<ProductDb>(
      `select ${PRODUCT_COLS} from public.products where shop_id = $1 and id = $2 for update`,
      [shopId, productId],
    );
    return rows[0] ? toProduct(rows[0]) : null;
  },

  async updateProduct(q, shopId, userId, productId, patch) {
    const set = setClause(patch, PRODUCT_SETTABLE, 4);
    const { rows } = await q.query<ProductDb>(
      `update public.products set ${set.sql ? `${set.sql}, ` : ""}updated_by = $3 where shop_id = $1 and id = $2 returning ${PRODUCT_COLS}`,
      [shopId, productId, userId, ...set.values],
    );
    return toProduct(rows[0] as ProductDb);
  },

  async listVariants(q, shopId, productId) {
    const { rows } = await q.query<VariantDb>(
      `select ${VARIANT_COLS} from public.product_variants where shop_id = $1 and product_id = $2 order by position, created_at, id`,
      [shopId, productId],
    );
    return rows.map(toVariant);
  },

  async insertVariant(q, shopId, userId, productId, v) {
    try {
      const { rows } = await q.query<VariantDb>(
        `insert into public.product_variants
           (shop_id, product_id, name, sku, price_minor, unit_code, quantity_step, min_quantity, tracking, attributes, position, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $12) returning ${VARIANT_COLS}`,
        [
          shopId,
          productId,
          v.name,
          v.sku,
          v.price_minor,
          v.unit_code,
          v.quantity_step,
          v.min_quantity,
          v.tracking,
          JSON.stringify(v.attributes),
          v.position,
          userId,
        ],
      );
      return toVariant(rows[0] as VariantDb);
    } catch (err) {
      if (code(err).code === "23505" && code(err).constraint === "product_variants_sku_unique")
        throw new SkuTakenError();
      throw err;
    }
  },

  async findExistingSkus(q, shopId, skusLower) {
    if (skusLower.length === 0) return new Set();
    const { rows } = await q.query<{ sku_lower: string }>(
      "select lower(sku) as sku_lower from public.product_variants where shop_id = $1 and lower(sku) = any($2)",
      [shopId, [...skusLower]],
    );
    return new Set(rows.map((r) => r.sku_lower));
  },

  async updateVariant(q, shopId, userId, productId, variantId, patch) {
    const set = setClause(patch, VARIANT_SETTABLE, 5);
    try {
      const { rows } = await q.query<VariantDb>(
        `update public.product_variants set ${set.sql ? `${set.sql}, ` : ""}updated_by = $4
          where shop_id = $1 and product_id = $2 and id = $3 returning ${VARIANT_COLS}`,
        [shopId, productId, variantId, userId, ...set.values],
      );
      return rows[0] ? toVariant(rows[0]) : null;
    } catch (err) {
      if (code(err).code === "23505" && code(err).constraint === "product_variants_sku_unique")
        throw new SkuTakenError();
      throw err;
    }
  },
};

export const pgCatalogRegistryRepo: CatalogRegistryRepo = {
  async listUnits(q) {
    const { rows } = await q.query<UnitRow>(
      "select code, kind, allows_fraction, name from public.catalog_units order by kind, code",
    );
    return rows;
  },
  async getUnit(q, c) {
    const { rows } = await q.query<UnitRow>(
      "select code, kind, allows_fraction, name from public.catalog_units where code = $1",
      [c],
    );
    return rows[0] ?? null;
  },
  async listCategories(q, f) {
    const where = ["status = 'active'"];
    const values: unknown[] = [];
    if (f.search) {
      values.push(likePattern(f.search));
      where.push(
        `(key ilike $${values.length} escape '\\' or labels ->> 'en' ilike $${values.length} escape '\\')`,
      );
    }
    if (f.parentKey) {
      values.push(f.parentKey);
      where.push(`parent_key = $${values.length}`);
    }
    const clause = where.join(" and ");
    const total = await q.query<{ n: string }>(
      `select count(*) as n from public.catalog_categories where ${clause}`,
      values,
    );
    values.push(f.limit, f.offset);
    const { rows } = await q.query<CategoryRow>(
      `select key, parent_key, labels, default_unit, default_tracking, status from public.catalog_categories
        where ${clause} order by key limit $${values.length - 1} offset $${values.length}`,
      values,
    );
    return { rows, total: Number(total.rows[0]?.n ?? 0) };
  },
  async getCategory(q, key) {
    const { rows } = await q.query<CategoryRow>(
      "select key, parent_key, labels, default_unit, default_tracking, status from public.catalog_categories where key = $1",
      [key],
    );
    return rows[0] ?? null;
  },
  async attributeDefs(q, key) {
    // The category and its parents, nearest first (depth at most 8, so a bad cycle in data cannot loop forever).
    const { rows } = await q.query<AttributeDef & { depth: number }>(
      `with recursive chain as (
         select key, parent_key, 0 as depth from public.catalog_categories where key = $1
         union all
         select c.key, c.parent_key, chain.depth + 1 from public.catalog_categories c join chain on c.key = chain.parent_key where chain.depth < 8
       )
       select distinct on (d.key, d.level) d.key, d.level, d.value_type, d.labels, d.required, d.constraints, d.position, chain.depth
         from public.catalog_attribute_defs d join chain on chain.key = d.category_key
        where d.status = 'active'
        order by d.key, d.level, chain.depth`,
      [key],
    );
    return rows
      .map(({ depth: _depth, ...def }) => def as AttributeDef)
      .sort(
        (a, b) =>
          a.level.localeCompare(b.level) || a.position - b.position || a.key.localeCompare(b.key),
      );
  },
};
