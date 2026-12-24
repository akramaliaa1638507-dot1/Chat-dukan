import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Phase 104: the payments of one customer (found through the customer's orders). EXPORT ONLY. A payment is a financial record that the law makes the
 * shop keep (7 years, legal check), and it holds no name, address or phone: the amount, the method, the status, the level of proof, the transaction id the
 * customer quoted (letters and digits only, a table check) and dates. The one personal thing a payment points to is the customer's picture of the
 * proof; that file is a chat media file and goes with the customer's media (media handler), after which the link is cut by the database. So erasing a
 * customer changes nothing here, and the data map says `kept_as_proof`. The export runs with `app.privacy_request` on, the condition under which the
 * row policy lets the export read without the `payments.read` permission (the same switch the orders handler uses).
 */
export const paymentsHandler: PrivacyHandler = {
  id: "payments",
  tables: ["public.payments"],

  async export(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const payments = await q.query<Record<string, unknown>>(
      `select p.id, p.order_id, p.method_key, p.provider_key, p.amount_minor, p.currency, p.status, p.verification_level, p.reference_claimed,
              p.claimed_amount_minor, p.claimed_paid_at, p.proof_received_at, p.status_reason, p.refunded_minor, p.confirmed_at, p.created_at
         from public.payments p
         join public.orders o on o.shop_id = p.shop_id and o.id = p.order_id
        where p.shop_id = $1 and o.customer_id = $2
        order by p.created_at, p.id`,
      [ctx.shopId, ctx.customerId],
    );
    const ids = payments.rows.map((p) => p["id"] as string);
    const events =
      ids.length === 0
        ? { rows: [] as Record<string, unknown>[] }
        : await q.query<Record<string, unknown>>(
            "select payment_id, from_status, to_status, verification_level, actor_type, reason, created_at from public.payment_events where shop_id = $1 and payment_id = any($2::uuid[]) order by payment_id, created_at, id",
            [ctx.shopId, ids],
          );
    const dates = (r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]));
    return { payments: payments.rows.map(dates), events: events.rows.map(dates) };
  },
};
