import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import type { StockOps } from "../inventory/stock.js";
import { ShopifyError } from "./client.js";
import type { ShopifyClient } from "./client.js";
import { buildOrderCreate, exportTag } from "./order-export.js";
import type { ExportOrder } from "./order-export.js";
import { accessToken } from "./tokens.js";

const OPEN_ORDER = new Set(["accepted", "confirmed", "fulfilling"]);

export interface ShopifyExportDeps {
  client: ShopifyClient;
  credentials: Pick<CredentialStore, "get" | "put">;
  app: { clientId: string; clientSecret: string };
}

/**
 * Phase 190: on `order.accepted`, create the order in Shopify ONCE. The row in shopify_order_exports is set to `sending`
 * before the call, outside any transaction. A second run never sends again: it looks the order up by its tag, and if Shopify
 * does not show it the row becomes `unknown` for a person. After Shopify took the stock, our hold becomes a sale.
 * `deps` null: this server has no Shopify app; a connected store's order is marked failed.
 */
export function createShopifyExportHandler(deps: ShopifyExportDeps | null, stock: Pick<StockOps, "commit">): OutboxHandler {
  return async (ctx) => {
    const orderId = ctx.event.payload["order_id"];
    if (typeof orderId !== "string") throw new PermanentJobError("bad order event");

    const found = await ctx.inTx(async (q) => {
      const { rows: accounts } = await q.query<{ id: string; domain: string; scopes: string[] | null }>(
        "select id, external_account_id as domain, array(select jsonb_array_elements_text(coalesce(capabilities->'scopes', '[]'::jsonb))) as scopes from public.integration_accounts where provider_key = 'shopify' and status = 'connected'",
      );
      const account = accounts[0];
      if (!account) return null;
      const { rows: orders } = await q.query<{ status: string; number: string; currency: string; discount: string; delivery: string; tax: string }>(
        "select status, order_number as number, currency, discount_minor as discount, delivery_fee_minor as delivery, tax_minor as tax from public.orders where id = $1",
        [orderId],
      );
      const o = orders[0];
      if (!o || !OPEN_ORDER.has(o.status)) return null;
      const { rows: items } = await q.query<{ variant_id: string | null; quantity: number; price: string; external_id: string | null }>(
        `select i.variant_id, i.quantity, i.unit_price_minor as price, r.external_id
           from public.order_items i left join public.external_refs r on r.variant_id = i.variant_id and r.integration_account_id = $2
          where i.order_id = $1 order by i.created_at, i.id`,
        [orderId, account.id],
      );
      await q.query(
        "insert into public.shopify_order_exports (shop_id, order_id, integration_account_id) values ($1, $2, $3) on conflict (shop_id, order_id) do nothing",
        [ctx.shopId, orderId, account.id],
      );
      const { rows: exports } = await q.query<{ status: string }>("select status from public.shopify_order_exports where order_id = $1 for update", [orderId]);
      const order: ExportOrder = {
        id: orderId,
        orderNumber: Number(o.number),
        currency: o.currency.trim(),
        discountMinor: Number(o.discount),
        deliveryFeeMinor: Number(o.delivery),
        taxMinor: Number(o.tax),
        items: items.map((i) => ({ variantId: i.variant_id, quantity: i.quantity, unitPriceMinor: Number(i.price) })),
      };
      const variants = new Map(items.flatMap((i) => (i.variant_id && i.external_id ? [[i.variant_id, i.external_id] as const] : [])));
      return { account, order, variants, status: exports[0]?.status };
    });
    if (!found || (found.status !== "pending" && found.status !== "sending")) return;
    const { account, order, variants } = found;

    const mark = (status: "pending" | "sending" | "failed" | "unknown", code: string | null) =>
      ctx.inTx(async (q) => {
        await q.query("update public.shopify_order_exports set status = $2, error_code = $3 where order_id = $1 and status <> 'created'", [orderId, status, code]);
      });
    const created = (shopifyId: string) =>
      ctx.inTx(async (q) => {
        await q.query("update public.shopify_order_exports set status = 'created', shopify_order_id = $2, error_code = null where order_id = $1", [orderId, shopifyId]);
        // Shopify's stock already went down. Without this the same units would be held here a second time.
        await stock.commit(q, ctx.shopId, { orderId, actor: { source: "system" } });
      });

    const built = buildOrderCreate(order, variants);
    if (!built.ok) return void (await mark("failed", built.reason));
    if (!deps) return void (await mark("failed", "not_configured"));
    if (!account.scopes?.includes("write_orders")) return void (await mark("failed", "reconnect_needed"));

    try {
      const token = await accessToken(deps, ctx.shopId, account.id, account.domain);
      if (!token) return void (await mark("failed", "reconnect_needed"));
      const target = { shopDomain: account.domain, accessToken: token };

      if (found.status === "sending") {
        const existing = await deps.client.findOrderByTag({ ...target, tag: exportTag(orderId) });
        return void (await (existing ? created(existing) : mark("unknown", "answer_lost")));
      }
      await mark("sending", null);
      const result = await deps.client.createOrder({ ...target, variables: built.variables });
      await (result.ok ? created(result.orderId) : mark("failed", "shopify_refused"));
    } catch (err) {
      if (!(err instanceof ShopifyError)) throw err;
      if (err.kind === "rejected") return void (await mark("failed", "shopify_refused"));
      // Throttled: Shopify did nothing, so it may be sent again. Unavailable: it may have been taken; stay `sending`.
      if (err.kind === "throttled" && found.status === "pending") await mark("pending", null);
      throw new RetryLaterError("shopify not reachable", 60);
    }
  };
}
