import { writeAudit } from "../../audit/audit-log.js";
import type { WebhookEventHandler } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { applyProduct, archiveProduct } from "./apply.js";
import { stockRefreshEvent } from "./events.js";
import { SHOPIFY_PROVIDER_KEY } from "./provider.js";
import { mapProduct } from "./rules.js";

/** Topics after which the store's token must not be kept. */
const ENDS_CONNECTION = new Set(["app/uninstalled", "shop/redact"]);
const PRODUCT_TOPICS = new Set(["products/create", "products/update", "products/delete"]);

/**
 * Worker side (phases 185 and 186): product changes are written to the catalog and the end of a connection revokes it.
 * We hold no Shopify customer data, so the customer privacy topics need nothing.
 */
export function createShopifyHandler(deps: { credentials: Pick<CredentialStore, "revoke"> | null }): WebhookEventHandler {
  return async (ctx) => {
    if (PRODUCT_TOPICS.has(ctx.event.eventType)) return applyProductEvent(ctx);
    if (ctx.event.eventType === "inventory_levels/update") return queueStockRefresh(ctx);
    if (!ENDS_CONNECTION.has(ctx.event.eventType)) return;
    const p = typeof ctx.payload === "object" && ctx.payload !== null ? (ctx.payload as Record<string, unknown>) : {};
    const domain = p["shop_domain"];
    if (typeof domain !== "string") return;
    const triggered = typeof p["triggered_at"] === "string" ? new Date(p["triggered_at"]) : null;
    const account = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ id: string; connected_at: string | null }>(
        "select id, capabilities->>'connected_at' as connected_at from public.integration_accounts where provider_key = $1 and external_account_id = $2 and status <> 'revoked'",
        [SHOPIFY_PROVIDER_KEY, domain],
      );
      return rows[0] ?? null;
    });
    if (!account) return;
    // A late "uninstalled" from before a reconnect must not break the new connection.
    if (triggered && account.connected_at && triggered.getTime() < new Date(account.connected_at).getTime()) return;
    const actor = { type: "system" } as const;
    if (deps.credentials) await deps.credentials.revoke(ctx.shopId, account.id, actor);
    await ctx.inTx(async (q) => {
      await q.query("update public.integration_accounts set status = 'revoked', last_error = null where id = $1 and provider_key = $2", [account.id, SHOPIFY_PROVIDER_KEY]);
      await writeAudit(q, { shopId: ctx.shopId, actor, action: "shopify.uninstalled", entityType: "integration_account", entityId: account.id, after: { provider: "shopify", status: "revoked" } });
    });
  };
}

/** Only a connected store whose currency was checked by the import. An event before that is covered by the import itself. */
async function applyProductEvent(ctx: Parameters<WebhookEventHandler>[0]): Promise<void> {
  const p = typeof ctx.payload === "object" && ctx.payload !== null ? (ctx.payload as Record<string, unknown>) : {};
  const domain = p["shop_domain"];
  const product = p["product"];
  if (typeof domain !== "string" || typeof product !== "object" || product === null) return;
  await ctx.inTx(async (q) => {
    const { rows } = await q.query<{ id: string; currency: string }>(
      `select a.id, s.default_currency as currency from public.integration_accounts a join public.shops s on s.id = a.shop_id
        where a.provider_key = $1 and a.external_account_id = $2 and a.status = 'connected' and a.capabilities->>'currency_ok' = 'true'`,
      [SHOPIFY_PROVIDER_KEY, domain],
    );
    const account = rows[0];
    if (!account) return;
    if (ctx.event.eventType === "products/delete") {
      const id = (product as Record<string, unknown>)["id"];
      if (typeof id === "number" && Number.isSafeInteger(id)) await archiveProduct(q, ctx.shopId, account.id, String(id));
      return;
    }
    const mapped = mapProduct(product, account.currency.trim());
    if (!mapped.ok) return void ctx.logger.warn({ reason: mapped.error }, "shopify product could not be applied");
    await applyProduct(q, ctx.shopId, account.id, mapped.product);
  });
}

async function queueStockRefresh(ctx: Parameters<WebhookEventHandler>[0]): Promise<void> {
  const p = typeof ctx.payload === "object" && ctx.payload !== null ? (ctx.payload as Record<string, unknown>) : {};
  const domain = p["shop_domain"];
  if (typeof domain !== "string") return;
  await ctx.inTx(async (q) => {
    const { rows } = await q.query<{ id: string }>("select id from public.integration_accounts where provider_key = $1 and external_account_id = $2 and status = 'connected'", [SHOPIFY_PROVIDER_KEY, domain]);
    if (rows[0]) await ctx.outbox.enqueue(q, stockRefreshEvent(ctx.shopId, rows[0].id, Date.now()));
  });
}
