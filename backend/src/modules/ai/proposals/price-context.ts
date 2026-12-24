import type { ProposalItem } from "@chatdukan/shared";
import type { Queryable } from "../../../db/pool.js";

/**
 * Phase 145: what a person needs to read when the assistant proposes a price change, beyond the line the tool writes (which holds only a variant id and a price): the product and variant names, the price now, and the shop
 * currency. Looked up by id inside the shop transaction of the person who reads the inbox, so the shop wall applies. Read only. A proposal still holds ids and numbers only; nothing here is stored in it.
 */
export const PRICE_CHANGE_TOOL = "catalog.price_change";

export interface PriceContext {
  productName: string;
  variantName: string;
  currentPriceMinor: number;
  currency: string | null;
}

export interface PriceContextPort {
  /** The variants of this shop among `variantIds`, by id. A variant that is not found (or is of another shop) is simply missing from the map. */
  priceContext(
    q: Queryable,
    shopId: string,
    variantIds: readonly string[],
  ): Promise<Map<string, PriceContext>>;
}

export const pgPriceContextPort: PriceContextPort = {
  async priceContext(q, shopId, variantIds) {
    const out = new Map<string, PriceContext>();
    if (variantIds.length === 0) return out;
    const { rows } = await q.query<{
      id: string;
      variant_name: string;
      product_name: string;
      price_minor: string | number;
      currency: string | null;
    }>(
      `select v.id, v.name as variant_name, p.name as product_name, v.price_minor, s.default_currency as currency
         from public.product_variants v
         join public.products p on p.shop_id = v.shop_id and p.id = v.product_id
         join public.shops s on s.id = v.shop_id
        where v.shop_id = $1 and v.id = any($2::uuid[])`,
      [shopId, [...variantIds]],
    );
    for (const r of rows)
      out.set(r.id, {
        productName: r.product_name,
        variantName: r.variant_name,
        currentPriceMinor: Number(r.price_minor),
        currency: r.currency,
      });
    return out;
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WAITING_OR_RUNNING: readonly string[] = ["proposed", "approved", "executing"];

/** The variant id a price proposal names, or null when its input is not what the tool writes. */
export const priceVariantIdOf = (item: Pick<ProposalItem, "tool_key" | "input">): string | null => {
  if (item.tool_key !== PRICE_CHANGE_TOOL) return null;
  const v = item.input["variant_id"];
  return typeof v === "string" && UUID.test(v) ? v : null;
};

/**
 * The price change detail of one proposal, or null. The price NOW is shown as "old" only while the change has not happened (proposed, approved, executing); after it ran (or failed or was rejected) the old price is not
 * known from the variant any more, so it is left out rather than shown wrong.
 */
export function priceChangeOf(
  item: Pick<ProposalItem, "tool_key" | "input" | "status">,
  found: ReadonlyMap<string, PriceContext>,
): NonNullable<ProposalItem["price_change"]> | null {
  const id = priceVariantIdOf(item);
  const next = item.input["new_price_minor"];
  if (id === null || typeof next !== "number" || !Number.isFinite(next)) return null;
  const c = found.get(id);
  if (!c) return null;
  return {
    product_name: c.productName,
    variant_name: c.variantName,
    old_price_minor: WAITING_OR_RUNNING.includes(item.status) ? c.currentPriceMinor : null,
    new_price_minor: next,
    currency: c.currency,
  };
}
