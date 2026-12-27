import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { setExternalStock } from "../inventory/external.js";
import { pgInventoryRepo } from "../inventory/repo.js";
import type { InventoryRepo } from "../inventory/repo.js";
import { applyProduct } from "./apply.js";
import { ShopifyError } from "./client.js";
import type { ShopifyClient } from "./client.js";
import { importEvent } from "./events.js";
import { mapProduct } from "./rules.js";
import { accessToken } from "./tokens.js";

export interface ShopifyImportDeps {
  client: ShopifyClient;
  credentials: Pick<CredentialStore, "get" | "put">;
  app: { clientId: string; clientSecret: string };
  inventory?: InventoryRepo;
}

/**
 * One page of a store read (first import, stock refresh and the nightly run). Shopify is read outside any transaction; each product is written in its own. The next page is
 * queued after the last product, so a retry repeats this page only (harmless). A store in another currency imports nothing.
 */
export function createShopifyImportHandler(deps: ShopifyImportDeps): OutboxHandler {
  return async (ctx) => {
    const { account_id: accountId, run, after } = ctx.event.payload;
    if (typeof accountId !== "string" || typeof run !== "string" || typeof after !== "string" || !/^\d{1,30}$/.test(after)) throw new PermanentJobError("bad shopify import event");

    const found = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ domain: string; currency: string }>(
        `select a.external_account_id as domain, s.default_currency as currency
           from public.integration_accounts a join public.shops s on s.id = a.shop_id
          where a.id = $1 and a.provider_key = 'shopify' and a.status = 'connected'`,
        [accountId],
      );
      return rows[0] ?? null;
    });
    if (!found) return;

    const fail = (code: string) =>
      ctx.inTx(async (q) => {
        await q.query("update public.integration_accounts set status = 'error', last_error = $2 where id = $1 and status = 'connected'", [accountId, code]);
      });

    let page;
    try {
      const token = await accessToken(deps, ctx.shopId, accountId, found.domain);
      if (!token) return void (await fail("reconnect_needed"));
      page = await deps.client.productPage({ shopDomain: found.domain, accessToken: token, afterId: after });
    } catch (err) {
      if (!(err instanceof ShopifyError)) throw err;
      if (err.kind !== "rejected") throw new RetryLaterError("shopify unavailable", 60);
      return void (await fail("shopify_rejected"));
    }
    if (page.currency !== found.currency.trim()) return void (await fail("currency_mismatch"));
    // Webhooks apply products only after the currency was checked.
    await ctx.inTx(async (q) => {
      await q.query("update public.integration_accounts set capabilities = capabilities || '{\"currency_ok\": true}'::jsonb where id = $1", [accountId]);
    });

    let skipped = 0;
    for (const raw of page.products) {
      if (ctx.signal.aborted) throw new Error("job was aborted");
      const mapped = mapProduct(raw, page.currency);
      if (!mapped.ok) {
        skipped += 1;
        continue;
      }
      await ctx.inTx(async (q) => {
        await applyProduct(q, ctx.shopId, accountId, mapped.product);
        // Stock comes from this fresh read even when the product text is older than what we have.
        const { rows } = await q.query<{ external_id: string; variant_id: string }>(
          "select external_id, variant_id from public.external_refs where integration_account_id = $1 and external_id = any($2) and variant_id is not null",
          [accountId, mapped.product.variants.map((v) => v.externalId)],
        );
        for (const r of rows) {
          const quantity = page.stock.get(r.external_id);
          if (quantity !== undefined) await setExternalStock(deps.inventory ?? pgInventoryRepo, q, ctx.shopId, r.variant_id, quantity);
        }
      });
    }
    if (skipped > 0) ctx.logger.warn({ skipped }, "shopify products could not be imported");

    await ctx.inTx(async (q) => {
      if (page.nextAfterId) await ctx.outbox.enqueue(q, importEvent(ctx.shopId, accountId, run, page.nextAfterId));
      else await q.query("update public.integration_accounts set last_sync_at = now(), last_error = null where id = $1", [accountId]);
    });
  };
}
