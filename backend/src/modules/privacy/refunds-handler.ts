import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Phase 111: the refunds and returns of one customer (found through the customer's orders). EXPORT ONLY. A refund is a financial record that the shop must
 * keep (7 years, legal check) and a return belongs to the same order; neither holds a name, an address or a phone (reason codes only, no free text note;
 * the one text is a short merchant reason for a rejection or a failure). So erasing a customer changes nothing here and the data map says `kept_as_proof`.
 * The export runs with `app.privacy_request` on, the condition under which the row policies let it read without the refund permissions.
 */
export const refundsHandler: PrivacyHandler = {
  id: "refunds",
  tables: ["public.refunds", "public.returns"],

  async export(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const refunds = await q.query<Record<string, unknown>>(
      `select r.id, r.payment_id, r.order_id, r.return_id, r.amount_minor, r.currency, r.status, r.mode, r.reason_code, r.requested_by_type, r.status_reason,
              r.decided_at, r.completed_at, r.created_at
         from public.refunds r
         join public.orders o on o.shop_id = r.shop_id and o.id = r.order_id
        where r.shop_id = $1 and o.customer_id = $2
        order by r.created_at, r.id`,
      [ctx.shopId, ctx.customerId],
    );
    const returns = await q.query<Record<string, unknown>>(
      `select t.id, t.order_id, t.status, t.requested_by_type, t.reason_code, t.outcome, t.status_reason, t.decided_at, t.received_at, t.closed_at, t.created_at
         from public.returns t
         join public.orders o on o.shop_id = t.shop_id and o.id = t.order_id
        where t.shop_id = $1 and o.customer_id = $2
        order by t.created_at, t.id`,
      [ctx.shopId, ctx.customerId],
    );
    const rids = refunds.rows.map((r) => r["id"] as string);
    const tids = returns.rows.map((r) => r["id"] as string);
    const none = { rows: [] as Record<string, unknown>[] };
    const refundEvents =
      rids.length === 0
        ? none
        : await q.query<Record<string, unknown>>(
            "select refund_id, from_status, to_status, actor_type, reason, created_at from public.refund_events where shop_id = $1 and refund_id = any($2::uuid[]) order by refund_id, created_at, id",
            [ctx.shopId, rids],
          );
    const items =
      tids.length === 0
        ? none
        : await q.query<Record<string, unknown>>(
            "select return_id, order_item_id, quantity from public.return_items where shop_id = $1 and return_id = any($2::uuid[]) order by return_id, created_at, id",
            [ctx.shopId, tids],
          );
    const returnEvents =
      tids.length === 0
        ? none
        : await q.query<Record<string, unknown>>(
            "select return_id, from_status, to_status, actor_type, reason, created_at from public.return_events where shop_id = $1 and return_id = any($2::uuid[]) order by return_id, created_at, id",
            [ctx.shopId, tids],
          );
    const dates = (r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]));
    return {
      refunds: refunds.rows.map(dates),
      refund_events: refundEvents.rows.map(dates),
      returns: returns.rows.map(dates),
      return_items: items.rows.map(dates),
      return_events: returnEvents.rows.map(dates),
    };
  },
};
