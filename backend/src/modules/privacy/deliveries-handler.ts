import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Phase 116: the deliveries of one customer (found through the customer's orders). EXPORT ONLY. A delivery is a record the shop keeps with the order (7 years,
 * legal check); it holds no name, address or phone (the address stays in the order, which has its own handler), only the status, the cash figures, the reason
 * code and short merchant texts. So erasing a customer changes nothing here and the data map says `kept_as_proof`. The export runs with `app.privacy_request`
 * on, the condition under which the row policy lets it read without the delivery permissions. The rider's user id and the person ids are not exported.
 */
export const deliveriesHandler: PrivacyHandler = {
  id: "deliveries",
  tables: ["public.deliveries"],

  async export(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const deliveries = await q.query<Record<string, unknown>>(
      `select d.id, d.order_id, d.method, d.courier_key, d.status, d.currency, d.cod_amount_minor, d.cod_collected_minor, d.cod_collected_at, d.cod_settled_at,
              d.failure_reason_code, d.status_reason, d.attempts, d.tracking_number, d.created_at
         from public.deliveries d
         join public.orders o on o.shop_id = d.shop_id and o.id = d.order_id
        where d.shop_id = $1 and o.customer_id = $2
        order by d.created_at, d.id`,
      [ctx.shopId, ctx.customerId],
    );
    const ids = deliveries.rows.map((r) => r["id"] as string);
    const events =
      ids.length === 0
        ? { rows: [] as Record<string, unknown>[] }
        : await q.query<Record<string, unknown>>(
            "select delivery_id, from_status, to_status, actor_type, reason_code, reason, created_at from public.delivery_events where shop_id = $1 and delivery_id = any($2::uuid[]) order by delivery_id, created_at, id",
            [ctx.shopId, ids],
          );
    const dates = (r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]));
    return { deliveries: deliveries.rows.map(dates), delivery_events: events.rows.map(dates) };
  },
};
