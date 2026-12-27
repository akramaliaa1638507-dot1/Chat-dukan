import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import type { StockOps } from "../inventory/stock.js";
import type { ExportOrder } from "../shopify/order-export.js";
import { WooCommerceError } from "./client.js";
import type { WooCommerceClient } from "./client.js";
import { parseWooKeys } from "./import.js";
import { buildWooOrder } from "./order-export.js";

const OPEN_ORDER = new Set(["accepted", "confirmed", "fulfilling"]);

export interface WooOrderDeps {
  client: WooCommerceClient;
  credentials: Pick<CredentialStore, "get">;
}

/**
 * Phase 197: on `order.accepted`, create the order in WooCommerce ONCE, in the same table and with the same states as the
 * Shopify export (phase 190; `shopify_order_id` holds the WooCommerce id). `sending` is saved before the call. A second run
 * never sends again: it looks for our id on the newer orders, else `unknown`. `deps` null: no credential key on this server.
 */
export function createWooCommerceExportHandler(deps: WooOrderDeps | null, stock: Pick<StockOps, "commit">): OutboxHandler {
  return async (ctx) => {
    const orderId = ctx.event.payload["order_id"];
    if (typeof orderId !== "string") throw new PermanentJobError("bad order event");

    const found = await ctx.inTx(async (q) => {
      const { rows: accounts } = await q.query<{ id: string; url: string }>(
        "select id, external_account_id as url from public.integration_accounts where provider_key = 'woocommerce' and status = 'connected'",
      );
      const account = accounts[0];
      if (!account) return null;
      const { rows: orders } = await q.query<{ status: string; number: string; currency: string; discount: string; delivery: string; tax: string; created_at: Date }>(
        "select status, order_number as number, currency, discount_minor as discount, delivery_fee_minor as delivery, tax_minor as tax, created_at from public.orders where id = $1",
        [orderId],
      );
      const o = orders[0];
      if (!o || !OPEN_ORDER.has(o.status)) return null;
      const { rows: items } = await q.query<{ variant_id: string | null; quantity: number; price: string; external_id: string | null; product_external_id: string | null }>(
        `select i.variant_id, i.quantity, i.unit_price_minor as price, r.external_id, p.external_id as product_external_id
           from public.order_items i
           left join public.external_refs r on r.variant_id = i.variant_id and r.integration_account_id = $2
           left join public.external_refs p on p.product_id = r.product_id and p.variant_id is null and p.integration_account_id = $2
          where i.order_id = $1 order by i.created_at, i.id`,
        [orderId, account.id],
      );
      await q.query("insert into public.shopify_order_exports (shop_id, order_id, integration_account_id) values ($1, $2, $3) on conflict (shop_id, order_id) do nothing", [ctx.shopId, orderId, account.id]);
      const { rows: exports } = await q.query<{ status: string }>("select status from public.shopify_order_exports where order_id = $1 and integration_account_id = $2 for update", [orderId, account.id]);
      const order: ExportOrder = {
        id: orderId,
        orderNumber: Number(o.number),
        currency: o.currency.trim(),
        discountMinor: Number(o.discount),
        deliveryFeeMinor: Number(o.delivery),
        taxMinor: Number(o.tax),
        items: items.map((i) => ({ variantId: i.variant_id, quantity: i.quantity, unitPriceMinor: Number(i.price) })),
      };
      const store = new Map(items.flatMap((i) => (i.variant_id && i.external_id && i.product_external_id ? [[i.variant_id, { productId: i.product_external_id, variantId: i.external_id }] as const] : [])));
      return { account, order, store, createdAt: o.created_at, status: exports[0]?.status };
    });
    if (!found || (found.status !== "pending" && found.status !== "sending")) return;

    const mark = (status: string, code: string | null) =>
      ctx.inTx(async (q) => {
        await q.query("update public.shopify_order_exports set status = $2, error_code = $3 where order_id = $1 and status <> 'created'", [orderId, status, code]);
      });
    const created = (storeId: string) =>
      ctx.inTx(async (q) => {
        await q.query("update public.shopify_order_exports set status = 'created', shopify_order_id = $2, error_code = null where order_id = $1", [orderId, storeId]);
        // The store's stock already went down; without this the units would be held here a second time.
        await stock.commit(q, ctx.shopId, { orderId, actor: { source: "system" } });
      });

    const built = buildWooOrder(found.order, found.store);
    if (!built.ok) return void (await mark("failed", built.reason));
    const raw = deps ? await deps.credentials.get(ctx.shopId, found.account.id, { type: "system" }) : null;
    const keys = raw === null ? null : parseWooKeys(raw);
    if (!deps || !keys) return void (await mark("failed", "reconnect_needed"));

    try {
      if (found.status === "sending") {
        const existing = await deps.client.findOrder(found.account.url, keys, orderId, found.createdAt);
        return void (await (existing ? created(existing) : mark("unknown", "answer_lost")));
      }
      await mark("sending", null);
      await created(await deps.client.createOrder(found.account.url, keys, built.body));
    } catch (err) {
      if (!(err instanceof WooCommerceError)) throw err;
      if (err.kind === "rejected") return void (await mark("failed", "store_refused"));
      // The store may have taken it: the row stays `sending`, the retry only looks.
      throw new RetryLaterError("woocommerce not reachable", 120);
    }
  };
}

/** On `order.cancelled`: set the store's order to cancelled (WooCommerce puts the stock back). Safe to repeat. */
export function createWooCommerceCancelHandler(deps: WooOrderDeps | null): OutboxHandler {
  return async (ctx) => {
    const orderId = ctx.event.payload["order_id"];
    if (typeof orderId !== "string") throw new PermanentJobError("bad order event");
    const row = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ status: string; store_id: string | null; account_id: string; url: string | null; created_at: Date }>(
        `select e.status, e.shopify_order_id as store_id, a.id as account_id, case when a.status = 'connected' then a.external_account_id end as url, o.created_at
           from public.shopify_order_exports e
           join public.integration_accounts a on a.id = e.integration_account_id and a.provider_key = 'woocommerce'
           join public.orders o on o.id = e.order_id
          where e.order_id = $1`,
        [orderId],
      );
      return rows[0] ?? null;
    });
    if (!row || row.status === "cancelled" || row.status === "failed") return;

    const write = (sql: string, args: unknown[]) =>
      ctx.inTx(async (q) => {
        await q.query(sql, [orderId, ...args]);
      });
    const problem = (code: string) => write("update public.shopify_order_exports set error_code = $2 where order_id = $1", [code]);
    if (row.status === "pending") return write("update public.shopify_order_exports set status = 'failed', error_code = 'order_cancelled' where order_id = $1", []);

    const raw = deps && row.url ? await deps.credentials.get(ctx.shopId, row.account_id, { type: "system" }) : null;
    const keys = raw === null ? null : parseWooKeys(raw);
    if (!deps || !row.url || !keys) return problem("cancel_failed");
    try {
      const storeId = row.store_id ?? (await deps.client.findOrder(row.url, keys, orderId, row.created_at));
      if (!storeId) return await problem("cancel_unconfirmed");
      await deps.client.cancelOrder(row.url, keys, storeId);
      await write("update public.shopify_order_exports set status = 'cancelled', shopify_order_id = $2, error_code = null where order_id = $1", [storeId]);
    } catch (err) {
      if (!(err instanceof WooCommerceError)) throw err;
      if (err.kind === "rejected") return problem("cancel_failed");
      throw new RetryLaterError("woocommerce not reachable", 120);
    }
  };
}
