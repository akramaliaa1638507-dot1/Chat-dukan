import type { Queryable } from "../../db/pool.js";
import type { MappedProduct } from "./rules.js";
import { isStale } from "./rules.js";

/**
 * Writes one Shopify product into the catalog (phase 186). Call inside ONE transaction of the shop: `app.sync_account` opens
 * the narrow write path of migration 72. Safe to repeat: an older copy is ignored, the same copy changes nothing.
 */
export async function applyProduct(q: Queryable, shopId: string, accountId: string, product: MappedProduct): Promise<"applied" | "stale"> {
  await q.query("select set_config('app.sync_account', $1, true)", [accountId]);
  const { rows: refs } = await q.query<{ product_id: string; external_updated_at: Date }>(
    "select product_id, external_updated_at from public.external_refs where integration_account_id = $1 and external_id = $2 and variant_id is null for update",
    [accountId, product.externalId],
  );
  const ref = refs[0];
  if (ref && isStale(ref.external_updated_at, product.updatedAt)) return "stale";

  let productId = ref?.product_id;
  if (productId) {
    await q.query("update public.products set name = $3, status = $4 where shop_id = $1 and id = $2", [shopId, productId, product.name, product.status]);
    await q.query("update public.external_refs set external_updated_at = $3 where integration_account_id = $1 and product_id = $2 and variant_id is null", [accountId, productId, product.updatedAt]);
  } else {
    const { rows } = await q.query<{ id: string }>("insert into public.products (shop_id, name, status) values ($1, $2, $3) returning id", [shopId, product.name, product.status]);
    productId = rows[0]?.id;
    if (!productId) throw new Error("product was not written");
    await q.query("insert into public.external_refs (shop_id, integration_account_id, product_id, external_id, external_updated_at) values ($1, $2, $3, $4, $5)", [shopId, accountId, productId, product.externalId, product.updatedAt]);
  }

  const { rows: linked } = await q.query<{ external_id: string; variant_id: string }>(
    "select external_id, variant_id from public.external_refs where integration_account_id = $1 and product_id = $2 and variant_id is not null",
    [accountId, productId],
  );
  const known = new Map(linked.map((r) => [r.external_id, r.variant_id]));
  // Cleared first, so two variants that swapped their SKU do not collide. Variants not in this copy stay archived.
  const seen = new Set(product.variants.map((v) => v.externalId));
  for (const [externalId, variantId] of known) {
    await q.query("update public.product_variants set sku = case when $3 then null else sku end, status = case when $3 then status else 'archived' end where shop_id = $1 and id = $2", [shopId, variantId, seen.has(externalId)]);
  }

  for (const [position, v] of product.variants.entries()) {
    const existing = known.get(v.externalId);
    let sku = v.sku;
    if (sku !== null) {
      // SKUs are unique per shop here, not in Shopify: a second use is dropped.
      const { rows } = await q.query("select 1 from public.product_variants where shop_id = $1 and lower(sku) = lower($2) limit 1", [shopId, sku]);
      if (rows.length > 0) sku = null;
    }
    if (existing) {
      await q.query("update public.product_variants set name = $3, sku = $4, price_minor = $5, position = $6, status = 'active' where shop_id = $1 and id = $2", [shopId, existing, v.name, sku, v.priceMinor, position]);
    } else {
      const { rows } = await q.query<{ id: string }>("insert into public.product_variants (shop_id, product_id, name, sku, price_minor, position) values ($1, $2, $3, $4, $5, $6) returning id", [shopId, productId, v.name, sku, v.priceMinor, position]);
      const id = rows[0]?.id;
      if (!id) throw new Error("variant was not written");
      await q.query("insert into public.external_refs (shop_id, integration_account_id, product_id, variant_id, external_id, external_updated_at) values ($1, $2, $3, $4, $5, $6)", [shopId, accountId, productId, id, v.externalId, product.updatedAt]);
    }
  }
  return "applied";
}

/** A product deleted in Shopify is archived, never erased (old orders refer to it). */
export async function archiveProduct(q: Queryable, shopId: string, accountId: string, externalId: string): Promise<void> {
  await q.query("select set_config('app.sync_account', $1, true)", [accountId]);
  await q.query(
    `update public.products set status = 'archived' where shop_id = $1 and id in
       (select product_id from public.external_refs where integration_account_id = $2 and external_id = $3 and variant_id is null)`,
    [shopId, accountId, externalId],
  );
}
