import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Phase 134: the internal notes of the merchant AI on the conversations of ONE customer. A note is the assistant's remark and may mention the customer, so a customer's erasure DELETES the notes
 * of the customer's conversations. Both run with `app.privacy_request` on, the only condition under which the worker may read or delete this table (migration 54). The agent id and the run id
 * are not exported (they are the shop's, not the customer's).
 */
export const aiNotesHandler: PrivacyHandler = {
  id: "ai_notes",
  tables: ["public.ai_notes"],

  async export(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const { rows } = await q.query<Record<string, unknown>>(
      `select n.id, n.conversation_id, n.kind, n.text, n.created_at
         from public.ai_notes n
         join public.conversations c on c.shop_id = n.shop_id and c.id = n.conversation_id
        where n.shop_id = $1 and c.customer_id = $2
        order by n.created_at, n.id`,
      [ctx.shopId, ctx.customerId],
    );
    return {
      ai_notes: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]))),
    };
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const res = await q.query(
      `delete from public.ai_notes n
        using public.conversations c
        where n.shop_id = $1 and c.shop_id = n.shop_id and c.id = n.conversation_id and c.customer_id = $2`,
      [ctx.shopId, ctx.customerId],
    );
    return { ai_notes: res.rowCount ?? 0 };
  },
};
