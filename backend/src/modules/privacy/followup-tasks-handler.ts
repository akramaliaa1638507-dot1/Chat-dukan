import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Phase 141: the follow-up tasks of the merchant AI on the conversations of ONE customer. A task title is the assistant's text and may mention the customer, so a customer's erasure DELETES the tasks of the
 * customer's conversations. Both run with `app.privacy_request` on, the only condition under which the worker may read or delete this table (migration 57). The agent id, the run id and the id of the person who
 * finished a task are not exported (they are the shop's, not the customer's).
 */
export const followupTasksHandler: PrivacyHandler = {
  id: "followup_tasks",
  tables: ["public.followup_tasks"],

  async export(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const { rows } = await q.query<Record<string, unknown>>(
      `select t.id, t.conversation_id, t.title, t.due_at, t.status, t.done_at, t.created_at
         from public.followup_tasks t
         join public.conversations c on c.shop_id = t.shop_id and c.id = t.conversation_id
        where t.shop_id = $1 and c.customer_id = $2
        order by t.created_at, t.id`,
      [ctx.shopId, ctx.customerId],
    );
    return {
      followup_tasks: rows.map((r) =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)])),
      ),
    };
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    await q.query("select set_config('app.privacy_request', 'on', true)");
    const res = await q.query(
      `delete from public.followup_tasks t
        using public.conversations c
        where t.shop_id = $1 and c.shop_id = t.shop_id and c.id = t.conversation_id and c.customer_id = $2`,
      [ctx.shopId, ctx.customerId],
    );
    return { followup_tasks: res.rowCount ?? 0 };
  },
};
