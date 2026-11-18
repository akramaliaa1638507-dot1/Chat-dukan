import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const EXPORT_CAP = 5000;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * The customer's conversations and every message in them. Export lists the messages in order (capped at 5000; the export says so
 * when it is cut). Erase deletes the messages and then the conversations. A message's media rows are NOT deleted here: the media
 * handler (registered before this one) has already marked them for file deletion.
 */
export const conversationsHandler: PrivacyHandler = {
  id: "conversations",
  tables: ["public.messages", "public.conversations"],

  async export(q: Queryable, ctx: PrivacyContext) {
    const conversations = await q.query<{
      id: string;
      channel_key: string;
      status: string;
      created_at: Date | string;
    }>(
      "select id, channel_key, status, created_at from public.conversations where shop_id = $1 and customer_id = $2 order by created_at, id",
      [ctx.shopId, ctx.customerId],
    );
    const messages = await q.query<Record<string, unknown>>(
      `select m.conversation_id, m.direction, m.sender_type, m.content_type, m.text, m.delivery_status, m.created_at, md.kind as media_kind, md.mime as media_mime
         from public.messages m
         join public.conversations c on c.shop_id = m.shop_id and c.id = m.conversation_id
         left join public.message_media md on md.shop_id = m.shop_id and md.id = m.media_id
        where m.shop_id = $1 and c.customer_id = $2
        order by m.created_at, m.id
        limit ${EXPORT_CAP + 1}`,
      [ctx.shopId, ctx.customerId],
    );
    const cut = messages.rows.length > EXPORT_CAP;
    return {
      conversations: conversations.rows.map((c) => ({
        id: c.id,
        channel_key: c.channel_key,
        status: c.status,
        created_at: iso(c.created_at),
      })),
      messages: messages.rows
        .slice(0, EXPORT_CAP)
        .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)]))),
      messages_cut_at: cut ? EXPORT_CAP : null,
    };
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    const messages = await q.query(
      "delete from public.messages where shop_id = $1 and conversation_id in (select id from public.conversations where shop_id = $1 and customer_id = $2)",
      [ctx.shopId, ctx.customerId],
    );
    const conversations = await q.query(
      "delete from public.conversations where shop_id = $1 and customer_id = $2",
      [ctx.shopId, ctx.customerId],
    );
    return {
      messages_deleted: messages.rowCount ?? 0,
      conversations_deleted: conversations.rowCount ?? 0,
    };
  },
};
