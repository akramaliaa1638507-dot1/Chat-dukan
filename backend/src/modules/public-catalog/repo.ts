import type { Queryable } from "../../db/pool.js";

/** The shop behind a public link: only what the page needs. `shop_id` stays on the server. */
export interface PublicShopRow {
  shop_id: string;
  name: string;
  currency: string;
  language: string;
}

/** One variant of one offered product, with the product's fields repeated (the service groups the rows). */
export interface PublicRow {
  product_id: string;
  product_name: string;
  description: string | null;
  category_key: string;
  category_label: string;
  variant_id: string;
  variant_name: string;
  price_minor: number;
  unit_code: string;
  unit_name: string;
  quantity_step: number;
  min_quantity: number;
  in_stock: boolean;
}

export interface PublicListFilter {
  category: string | null;
  /** Language of the category label (falls back to English in SQL). */
  language: string;
  limit: number;
  offset: number;
}

/**
 * Reads for the public page. `resolveShop` runs in a transaction with NO shop and NO person (private.public_catalog_shop, a definer
 * function, migration 14); the two list functions run in a transaction whose shop id is the one `resolveShop` returned, under row
 * level security, so another shop's rows cannot match even if a query forgot its shop filter.
 *
 * The SQL selects an allow list of columns. It must never select a SKU, a stock number, an author or an attribute blob; the guard
 * test (public-catalog.guard.test.ts) reads this file and fails if one appears.
 */
export interface PublicCatalogRepo {
  resolveShop(q: Queryable, slug: string): Promise<PublicShopRow | null>;
  listRows(
    q: Queryable,
    shopId: string,
    filter: PublicListFilter,
  ): Promise<{ rows: PublicRow[]; total: number }>;
  listCategories(
    q: Queryable,
    shopId: string,
    language: string,
  ): Promise<{ key: string; label: string }[]>;
}

// A product is offered when it is active and has at least one active variant. The same predicate counts, lists and groups.
const OFFERED = `p.shop_id = $1 and p.status = 'active'
    and exists (select 1 from public.product_variants x where x.shop_id = p.shop_id and x.product_id = p.id and x.status = 'active')`;

interface RawRow {
  product_id: string;
  product_name: string;
  description: string | null;
  category_key: string;
  category_label: string;
  variant_id: string;
  variant_name: string;
  price_minor: string | number;
  unit_code: string;
  unit_name: string;
  quantity_step: string | number;
  min_quantity: string | number;
  in_stock: boolean;
}

export const pgPublicCatalogRepo: PublicCatalogRepo = {
  async resolveShop(q, slug) {
    const { rows } = await q.query<PublicShopRow>(
      "select shop_id, name, currency, language from private.public_catalog_shop($1)",
      [slug],
    );
    const r = rows[0];
    return r
      ? { shop_id: r.shop_id, name: r.name, currency: r.currency, language: r.language }
      : null;
  },

  async listRows(q, shopId, f) {
    const count = await q.query<{ total: number }>(
      `select count(*)::int as total from public.products p where ${OFFERED} and ($2::text is null or p.category_key = $2::text)`,
      [shopId, f.category],
    );
    const { rows } = await q.query<RawRow>(
      `with page as (
         select p.id, p.name, p.description, p.category_key, p.created_at
         from public.products p
         where ${OFFERED} and ($2::text is null or p.category_key = $2::text)
         order by p.created_at desc, p.id
         limit $3 offset $4
       )
       select page.id as product_id, page.name as product_name, page.description, page.category_key,
              coalesce(c.labels ->> $5::text, c.labels ->> 'en') as category_label,
              v.id as variant_id, v.name as variant_name, v.price_minor, v.unit_code, u.name as unit_name,
              v.quantity_step, v.min_quantity,
              coalesce(l.available, 0) >= v.min_quantity as in_stock
       from page
       join public.product_variants v on v.shop_id = $1 and v.product_id = page.id and v.status = 'active'
       join public.catalog_categories c on c.key = page.category_key
       join public.catalog_units u on u.code = v.unit_code
       left join public.inventory_levels l on l.shop_id = v.shop_id and l.variant_id = v.id
       order by page.created_at desc, page.id, v.position, v.created_at, v.id`,
      [shopId, f.category, f.limit, f.offset, f.language],
    );
    return {
      total: count.rows[0]?.total ?? 0,
      rows: rows.map((r) => ({
        product_id: r.product_id,
        product_name: r.product_name,
        description: r.description,
        category_key: r.category_key,
        category_label: r.category_label,
        variant_id: r.variant_id,
        variant_name: r.variant_name,
        price_minor: Number(r.price_minor),
        unit_code: r.unit_code,
        unit_name: r.unit_name,
        quantity_step: Number(r.quantity_step),
        min_quantity: Number(r.min_quantity),
        in_stock: r.in_stock,
      })),
    };
  },

  async listCategories(q, shopId, language) {
    const { rows } = await q.query<{ key: string; label: string }>(
      `select c.key, coalesce(c.labels ->> $2::text, c.labels ->> 'en') as label
       from public.catalog_categories c
       where c.key in (select p.category_key from public.products p where ${OFFERED})
       order by label, c.key`,
      [shopId, language],
    );
    return rows.map((r) => ({ key: r.key, label: r.label }));
  },
};

// ---------------------------------------------------------------- the merchant switch

export class CatalogPageNotActiveError extends Error {
  constructor() {
    super("the catalog page can only be turned on for an active shop");
    this.name = "CatalogPageNotActiveError";
  }
}

export interface CatalogPageRow {
  slug: string;
  enabled: boolean;
  status: string;
}

/** Storage of the switch. Runs on the Queryable of an open shop transaction (a member, row level security on). */
export interface CatalogPageRepo {
  load(q: Queryable, shopId: string): Promise<CatalogPageRow | null>;
  /** Returns the PREVIOUS value (private.set_catalog_enabled checks membership, catalog.write, a human actor and the shop status). */
  setEnabled(q: Queryable, shopId: string, enabled: boolean): Promise<boolean>;
}

function code(err: unknown): string | undefined {
  return typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
}

export const pgCatalogPageRepo: CatalogPageRepo = {
  async load(q, shopId) {
    const { rows } = await q.query<{ slug: string; catalog_enabled: boolean; status: string }>(
      "select slug, catalog_enabled, status from public.shops where id = $1",
      [shopId],
    );
    const r = rows[0];
    return r ? { slug: r.slug, enabled: r.catalog_enabled, status: r.status } : null;
  },

  async setEnabled(q, shopId, enabled) {
    try {
      const { rows } = await q.query<{ previous: boolean }>(
        "select private.set_catalog_enabled($1, $2) as previous",
        [shopId, enabled],
      );
      return rows[0]?.previous === true;
    } catch (err) {
      if (code(err) === "CD042") throw new CatalogPageNotActiveError();
      throw err;
    }
  },
};
