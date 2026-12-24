import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Phase 123: the refund recommendations of the merchant AI that belong to ONE customer (found through the customer's orders). They are the assistant's opinion about a refund,
 * not a record the shop must keep, and the advisory text may mention the customer, so a customer's erasure DELETES them. Both run with `app.privacy_request` on, the only
 * condition under which the worker may read or delete this table (migration 51). The agent id and the run id are not exported (they are the shop's, not the customer's).
 */
export const aiRecommendationsHandler: PrivacyHandler = {
  id: "ai_recommendations",
  tables: ["public.ai_recommendations"],

  async export(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const { rows } = await q.query<Record<string, unknown>>(
      `select a.id, a.kind, a.order_id, a.payment_id, a.currency, a.max_refundable_minor, a.suggested_amount_minor, a.reason_code, a.confidence, a.rationale, a.status, a.created_at
         from public.ai_recommendations a
         join public.orders o on o.shop_id = a.shop_id and o.id = a.order_id
        where a.shop_id = $1 and o.customer_id = $2
        order by a.created_at, a.id`,
      [ctx.shopId, ctx.customerId],
    );
    return {
      ai_recommendations: rows.map((r) =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)])),
      ),
    };
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const res = await q.query(
      `delete from public.ai_recommendations a
        using public.orders o
        where a.shop_id = $1 and o.shop_id = a.shop_id and o.id = a.order_id and o.customer_id = $2`,
      [ctx.shopId, ctx.customerId],
    );
    return { ai_recommendations: res.rowCount ?? 0 };
  },
};
