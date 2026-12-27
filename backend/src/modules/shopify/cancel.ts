import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { ShopifyError } from "./client.js";
import { stockRefreshEvent } from "./events.js";
import { exportTag } from "./order-export.js";
import type { ShopifyExportDeps } from "./export.js";
import { accessToken } from "./tokens.js";

/**
 * Phase 191: on `order.cancelled`, cancel the order we created in Shopify, with restock. Safe to repeat. An order that never
 * left is closed here. A lost create answer is looked up by tag. What could not be cancelled keeps `error_code` for a person.
 */
export function createShopifyCancelHandler(deps: ShopifyExportDeps | null): OutboxHandler {
  return async (ctx) => {
    const orderId = ctx.event.payload["order_id"];
    if (typeof orderId !== "string") throw new PermanentJobError("bad order event");

    const row = await ctx.inTx(async (q) => {
      const { rows } = await q.query<{ status: string; shopify_id: string | null; account_id: string; domain: string | null }>(
        `select e.status, e.shopify_order_id as shopify_id, a.id as account_id,
                case when a.status = 'connected' then a.external_account_id end as domain
           from public.shopify_order_exports e join public.integration_accounts a on a.id = e.integration_account_id and a.provider_key = 'shopify'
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
    if (!deps || !row.domain) return problem("cancel_failed");

    try {
      const token = await accessToken(deps, ctx.shopId, row.account_id, row.domain);
      if (!token) return await problem("cancel_failed");
      const target = { shopDomain: row.domain, accessToken: token };
      const shopifyId = row.shopify_id ?? (await deps.client.findOrderByTag({ ...target, tag: exportTag(orderId) }));
      if (!shopifyId) return await problem("cancel_unconfirmed");
      if (!(await deps.client.cancelOrder({ ...target, orderId: shopifyId }))) return await problem("cancel_failed");
      await write("update public.shopify_order_exports set status = 'cancelled', shopify_order_id = $2, error_code = null where order_id = $1", [shopifyId]);
    } catch (err) {
      if (!(err instanceof ShopifyError)) throw err;
      if (err.kind === "rejected") return problem("cancel_failed");
      throw new RetryLaterError("shopify not reachable", 60);
    }
    // Shopify restocks in the background; read the stock again shortly.
    await ctx.inTx(async (q) => {
      await ctx.outbox.enqueue(q, stockRefreshEvent(ctx.shopId, row.account_id, Date.now()));
    });
  };
}
