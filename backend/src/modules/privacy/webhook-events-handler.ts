import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const EXPORT_CAP = 1000;

/**
 * Provider events that a later phase linked to a customer (private.webhook_events.customer_id). Export gives the event skeleton and
 * the payload while it still exists; erase blanks the payload and keeps the skeleton (type, time, status), which holds no personal
 * data. An event not yet linked to a customer is NOT reached here: it is covered by the 90 day purge only (brief item 142).
 * Works only through the shop transaction it is given (row level security: this shop's events, update limited to the payload).
 */
export const webhookEventsHandler: PrivacyHandler = {
  id: "webhook_events",
  tables: ["private.webhook_events"],

  async export(q: Queryable, ctx: PrivacyContext) {
    const { rows } = await q.query<{
      provider_key: string;
      event_type: string;
      received_at: Date | string;
      status: string;
      payload: unknown;
      payload_purged_at: Date | string | null;
    }>(
      `select provider_key, event_type, received_at, status, payload, payload_purged_at
       from private.webhook_events
       where shop_id = $1 and customer_id = $2
       order by received_at, id
       limit ${EXPORT_CAP}`,
      [ctx.shopId, ctx.customerId],
    );
    const iso = (v: Date | string | null) => (v instanceof Date ? v.toISOString() : v);
    return rows.map((r) => ({
      ...r,
      received_at: iso(r.received_at),
      payload_purged_at: iso(r.payload_purged_at),
    }));
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    const res = await q.query(
      `update private.webhook_events
       set payload = '{}'::jsonb, payload_purged_at = coalesce(payload_purged_at, now())
       where shop_id = $1 and customer_id = $2 and payload <> '{}'::jsonb`,
      [ctx.shopId, ctx.customerId],
    );
    return { webhook_payloads_blanked: res.rowCount ?? 0 };
  },
};
