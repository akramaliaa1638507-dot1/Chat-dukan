import type { Queryable } from "../../../db/pool.js";
import type { MatchVariant } from "./matcher.js";

/** At most this many active variants of one shop are matched per message. More sets `truncated` (the caller must not trust "not found"). */
export const MATCH_VARIANT_LIMIT = 2000;
const ALIAS_LIMIT = 10000;

interface VariantRow {
  variant_id: string;
  product_id: string;
  product_name: string;
  variant_name: string;
  sku: string | null;
  price_minor: string | number;
  unit_code: string;
  quantity_step: string | number;
  min_quantity: string | number;
  counted: boolean;
  available: string | number;
}
interface AliasRow {
  product_id: string;
  variant_id: string | null;
  alias: string;
}

export interface MatchRepo {
  loadMatchable(
    q: Queryable,
    shopId: string,
  ): Promise<{ variants: MatchVariant[]; truncated: boolean }>;
  currency(q: Queryable, shopId: string): Promise<string | null>;
}

const num = (v: string | number): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) throw new Error("matching: bad number from the database");
  return n;
};
const safeInt = (v: string | number): number => {
  const n = num(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("matching: price out of range");
  return n;
};

/** Reads only. Active products and active variants of ONE shop, with the stock row if there is one and the shop's active aliases. */
export const pgMatchRepo: MatchRepo = {
  async loadMatchable(q, shopId) {
    const { rows } = await q.query<VariantRow>(
      `select v.id as variant_id, v.product_id, p.name as product_name, v.name as variant_name, v.sku, v.price_minor, v.unit_code,
              v.quantity_step, v.min_quantity, (l.variant_id is not null) as counted, coalesce(l.available, 0) as available
         from public.product_variants v
         join public.products p on p.shop_id = v.shop_id and p.id = v.product_id
         left join public.inventory_levels l on l.shop_id = v.shop_id and l.variant_id = v.id
        where v.shop_id = $1 and v.status = 'active' and p.status = 'active'
        order by v.id limit $2`,
      [shopId, MATCH_VARIANT_LIMIT + 1],
    );
    const truncated = rows.length > MATCH_VARIANT_LIMIT;
    const used = truncated ? rows.slice(0, MATCH_VARIANT_LIMIT) : rows;
    const { rows: al } = await q.query<AliasRow>(
      "select product_id, variant_id, alias from public.product_aliases where shop_id = $1 and status = 'active' order by id limit $2",
      [shopId, ALIAS_LIMIT],
    );
    const byProduct = new Map<string, string[]>();
    const byVariant = new Map<string, string[]>();
    for (const a of al) {
      const map = a.variant_id === null ? byProduct : byVariant;
      const key = a.variant_id === null ? a.product_id : a.variant_id;
      const list = map.get(key);
      if (list) list.push(a.alias);
      else map.set(key, [a.alias]);
    }
    const variants = used.map((r): MatchVariant => ({
      variantId: r.variant_id,
      productId: r.product_id,
      productName: r.product_name,
      variantName: r.variant_name,
      sku: r.sku,
      aliases: [...(byProduct.get(r.product_id) ?? []), ...(byVariant.get(r.variant_id) ?? [])],
      priceMinor: safeInt(r.price_minor),
      unitCode: r.unit_code,
      quantityStep: num(r.quantity_step),
      minQuantity: num(r.min_quantity),
      counted: r.counted,
      available: num(r.available),
    }));
    return { variants, truncated };
  },
  async currency(q, shopId) {
    const { rows } = await q.query<{ c: string | null }>(
      "select default_currency as c from public.shops where id = $1",
      [shopId],
    );
    return rows[0]?.c ?? null;
  },
};
