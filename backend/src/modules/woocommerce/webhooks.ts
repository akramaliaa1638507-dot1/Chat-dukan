import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler, WebhookEventHandler } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { archiveProduct } from "../shopify/apply.js";
import { WooCommerceError } from "./client.js";
import type { WooCommerceClient } from "./client.js";
import { WOOCOMMERCE_PRODUCT_EVENT, wooProductEvent } from "./events.js";
import { applyWooItem, parseWooKeys } from "./import.js";
import { WOOCOMMERCE_PROVIDER_KEY, WOOCOMMERCE_TOPICS } from "./provider.js";

const ACCOUNT = `select a.id, a.external_account_id as url, s.default_currency as currency
  from public.integration_accounts a join public.shops s on s.id = a.shop_id
  where a.provider_key = 'woocommerce' and a.status = 'connected'`;

/** Worker side of an incoming event: a deleted product is archived, any other change queues a read of that product. */
export function createWooCommerceWebhookHandler(): WebhookEventHandler {
  return async (ctx) => {
    const p = typeof ctx.payload === "object" && ctx.payload !== null ? (ctx.payload as Record<string, unknown>) : {};
    const url = p["store_url"];
    const productId = p["product_id"];
    if (typeof url !== "string" || typeof productId !== "number") return;
    await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ id: string }>(`${ACCOUNT} and a.external_account_id = $1`, [url]);
      const account = rows[0];
      if (!account) return;
      if (ctx.event.eventType === "product.deleted") await archiveProduct(q, ctx.shopId, account.id, String(productId));
      else await ctx.outbox.enqueue(q, wooProductEvent(ctx.shopId, account.id, productId, ctx.event.id));
    });
  };
}

export { WOOCOMMERCE_PRODUCT_EVENT };

export function createWooCommerceProductHandler(deps: { client: WooCommerceClient; credentials: Pick<CredentialStore, "get"> }): OutboxHandler {
  return async (ctx) => {
    const { account_id: accountId, product_id: productId } = ctx.event.payload;
    if (typeof accountId !== "string" || typeof productId !== "number") throw new PermanentJobError("bad woocommerce product event");
    const account = await ctx.inTx(async (q) => (await q.query<{ url: string; currency: string }>(`${ACCOUNT} and a.id = $1`, [accountId])).rows[0] ?? null);
    if (!account) return;
    const raw = await deps.credentials.get(ctx.shopId, accountId, { type: "system" });
    const keys = raw === null ? null : parseWooKeys(raw);
    if (!keys) return;
    try {
      const { currency } = await deps.client.verify(account.url, keys);
      if (currency !== account.currency.trim()) return;
      const item = await deps.client.product(account.url, keys, productId);
      if (item) await applyWooItem(ctx, accountId, item, currency);
    } catch (err) {
      if (!(err instanceof WooCommerceError)) throw err;
      if (err.kind === "unavailable") throw new RetryLaterError("woocommerce unavailable", 120);
      // The hourly read handles a lost permission.
    }
  };
}

/** Creates our four webhooks in the store (old ones with our address are removed first, their secret is stale). */
export function createWooCommerceRegisterHandler(deps: { client: WooCommerceClient; credentials: Pick<CredentialStore, "get">; publicApiUrl: string | null }): OutboxHandler {
  return async (ctx) => {
    const accountId = ctx.event.payload["account_id"];
    if (typeof accountId !== "string") throw new PermanentJobError("bad woocommerce webhook event");
    if (!deps.publicApiUrl) return;
    const account = await ctx.inTx(async (q) => (await q.query<{ url: string }>(`${ACCOUNT} and a.id = $1`, [accountId])).rows[0] ?? null);
    if (!account) return;
    const raw = await deps.credentials.get(ctx.shopId, accountId, { type: "system" });
    const keys = raw === null ? null : parseWooKeys(raw);
    const secret = raw === null ? null : (JSON.parse(raw) as { webhook_secret?: unknown }).webhook_secret;
    if (!keys || typeof secret !== "string") return;
    const deliveryUrl = `${deps.publicApiUrl.replace(/\/+$/, "")}/webhooks/${WOOCOMMERCE_PROVIDER_KEY}`;
    try {
      await deps.client.replaceWebhooks(account.url, keys, { deliveryUrl, secret, topics: WOOCOMMERCE_TOPICS });
      // Phase 198: only this handler clears its own warning; a product read must not (import.ts).
      await ctx.inTx(async (q) => {
        await q.query("update public.integration_accounts set last_error = null where id = $1 and last_error = 'webhooks_failed'", [accountId]);
      });
    } catch (err) {
      if (!(err instanceof WooCommerceError)) throw err;
      if (err.kind === "unavailable") throw new RetryLaterError("woocommerce unavailable", 120);
      await ctx.inTx(async (q) => {
        await q.query("update public.integration_accounts set last_error = 'webhooks_failed' where id = $1", [accountId]);
      });
    }
  };
}
