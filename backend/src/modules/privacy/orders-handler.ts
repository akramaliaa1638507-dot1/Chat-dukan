import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Phase 99: the orders of one customer. Export gives each order with its items and its history as they are. Erase does NOT delete: the order is
 * a financial record that the law makes the shop keep (7 years, legal check), so only the personal part is blanked: the customer snapshot and the
 * shipping address become `{}`. Amounts, status, dates and items stay. The statement runs with `app.privacy_request` on (transaction local), the
 * one condition under which the order trigger (migration 45) and the row policies allow this change, and then only to blank those two columns.
 */
export const ordersHandler: PrivacyHandler = {
  id: "orders",
  tables: ["public.orders"],

  async export(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const orders = await q.query<Record<string, unknown>>(
      `select id, order_number, status, currency, subtotal_minor, discount_minor, delivery_fee_minor, tax_minor, total_minor, delivery_fee_mode, payment_method_key,
              shipping_address, customer_snapshot, placed_by_type, cancel_reason, created_at
         from public.orders where shop_id = $1 and customer_id = $2 order by created_at, id`,
      [ctx.shopId, ctx.customerId],
    );
    const ids = orders.rows.map((o) => o["id"] as string);
    const items =
      ids.length === 0
        ? { rows: [] as Record<string, unknown>[] }
        : await q.query<Record<string, unknown>>(
            "select order_id, product_name_snapshot, variant_name_snapshot, sku_snapshot, unit_price_minor, quantity, line_total_minor from public.order_items where shop_id = $1 and order_id = any($2::uuid[]) order by order_id, created_at, id",
            [ctx.shopId, ids],
          );
    const events =
      ids.length === 0
        ? { rows: [] as Record<string, unknown>[] }
        : await q.query<Record<string, unknown>>(
            "select order_id, from_status, to_status, actor_type, reason, created_at from public.order_events where shop_id = $1 and order_id = any($2::uuid[]) order by order_id, created_at, id",
            [ctx.shopId, ids],
          );
    const dates = (r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]));
    return {
      orders: orders.rows.map(dates),
      items: items.rows.map(dates),
      events: events.rows.map(dates),
    };
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const blanked = await q.query(
      `update public.orders set customer_snapshot = '{}'::jsonb, shipping_address = '{}'::jsonb
        where shop_id = $1 and customer_id = $2 and (customer_snapshot <> '{}'::jsonb or shipping_address <> '{}'::jsonb)`,
      [ctx.shopId, ctx.customerId],
    );
    return { orders_anonymized: blanked.rowCount ?? 0 };
  },
};
