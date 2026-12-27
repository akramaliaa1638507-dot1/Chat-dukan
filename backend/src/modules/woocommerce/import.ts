import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { setExternalStock } from "../inventory/external.js";
import { pgInventoryRepo } from "../inventory/repo.js";
import type { InventoryRepo } from "../inventory/repo.js";
import { applyProduct } from "../shopify/apply.js";
import { WOO_PAGE_SIZE, WooCommerceError } from "./client.js";
import type { WooCommerceClient, WooKeys, WooProductPage } from "./client.js";
import { wooImportEvent } from "./events.js";
import { mapWooProduct } from "./rules.js";

const MAX_PAGE = 2000;

export function parseWooKeys(text: string): WooKeys | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown> | null;
    const key = v?.["consumer_key"];
    const secret = v?.["consumer_secret"];
    return typeof key === "string" && typeof secret === "string" ? { consumerKey: key, consumerSecret: secret } : null;
  } catch {
    return null;
  }
}

/** Variant id to counted stock. Only rows whose own stock the store counts; the others are left as they are. */
export function wooStock(rows: readonly unknown[]): Map<string, number> {
  const stock = new Map<string, number>();
  for (const r of rows) {
    const v = typeof r === "object" && r !== null ? (r as Record<string, unknown>) : {};
    if (v["manage_stock"] === true && typeof v["stock_quantity"] === "number" && typeof v["id"] === "number") stock.set(String(v["id"]), v["stock_quantity"]);
  }
  return stock;
}

/** Writes one product and its counted stock in one transaction. False when it cannot be mapped. */
export async function applyWooItem(ctx: Pick<Parameters<OutboxHandler>[0], "inTx" | "shopId">, accountId: string, item: WooProductPage["products"][number], currency: string, inventory: InventoryRepo = pgInventoryRepo): Promise<boolean> {
  const mapped = mapWooProduct(item.product, item.variations, currency);
  if (!mapped.ok) return false;
  const stock = wooStock(item.variations.length > 0 ? item.variations : [item.product]);
  await ctx.inTx(async (q) => {
    await applyProduct(q, ctx.shopId, accountId, mapped.product);
    const { rows } = await q.query<{ external_id: string; variant_id: string }>(
      "select external_id, variant_id from public.external_refs where integration_account_id = $1 and external_id = any($2) and variant_id is not null",
      [accountId, mapped.product.variants.map((v) => v.externalId)],
    );
    for (const r of rows) {
      const quantity = stock.get(r.external_id);
      if (quantity !== undefined) await setExternalStock(inventory, q, ctx.shopId, r.variant_id, quantity);
    }
  });
  return true;
}

/** One page of a store read. The store is called outside any transaction; each product is written in its own. */
export function createWooCommerceImportHandler(deps: { client: WooCommerceClient; credentials: Pick<CredentialStore, "get">; inventory?: InventoryRepo }): OutboxHandler {
  return async (ctx) => {
    const { account_id: accountId, run, page: pageNo } = ctx.event.payload;
    if (typeof accountId !== "string" || typeof run !== "string" || typeof pageNo !== "number" || !Number.isInteger(pageNo) || pageNo < 1) throw new PermanentJobError("bad woocommerce import event");

    const found = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ url: string; currency: string }>(
        `select a.external_account_id as url, s.default_currency as currency
           from public.integration_accounts a join public.shops s on s.id = a.shop_id
          where a.id = $1 and a.provider_key = 'woocommerce' and a.status = 'connected'`,
        [accountId],
      );
      return rows[0] ?? null;
    });
    if (!found) return;

    const fail = (code: string) =>
      ctx.inTx(async (q) => {
        await q.query("update public.integration_accounts set status = 'error', last_error = $2 where id = $1 and status = 'connected'", [accountId, code]);
      });
    const raw = await deps.credentials.get(ctx.shopId, accountId, { type: "system" });
    const keys = raw === null ? null : parseWooKeys(raw);
    if (!keys) return void (await fail("reconnect_needed"));

    let page: WooProductPage;
    let currency: string;
    try {
      ({ currency } = await deps.client.verify(found.url, keys));
      if (currency !== found.currency.trim()) return void (await fail("currency_mismatch"));
      page = await deps.client.productPage(found.url, keys, pageNo);
    } catch (err) {
      if (!(err instanceof WooCommerceError)) throw err;
      if (err.kind === "unavailable") throw new RetryLaterError("woocommerce unavailable", 120);
      return void (await fail("reconnect_needed"));
    }

    let skipped = 0;
    for (const item of page.products) {
      if (ctx.signal.aborted) throw new Error("job was aborted");
      if (!(await applyWooItem(ctx, accountId, item, currency, deps.inventory))) skipped += 1;
    }
    if (skipped > 0) ctx.logger.warn({ skipped }, "woocommerce products could not be imported");

    await ctx.inTx(async (q) => {
      if (page.products.length === WOO_PAGE_SIZE && pageNo < MAX_PAGE) await ctx.outbox.enqueue(q, wooImportEvent(ctx.shopId, accountId, run, pageNo + 1));
      else await q.query("update public.integration_accounts set last_sync_at = now(), last_error = case when last_error = 'webhooks_failed' then last_error end where id = $1", [accountId]);
    });
  };
}
