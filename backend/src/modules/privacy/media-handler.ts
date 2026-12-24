import type { Queryable } from "../../db/pool.js";
import type { PrivacyContext, PrivacyHandler } from "./handlers.js";

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/**
 * Voice notes, images and documents that came with the customer's messages. A database transaction cannot delete a file, so erase
 * does the part it can: the transcript and the image analysis (phase 32B) are blanked and the row is marked pending_delete. The FILE stays in storage until the storage
 * job of a later phase removes it and the row (brief item 154, open). This handler is registered BEFORE the conversations handler
 * because it finds the media through the messages that are about to be deleted.
 * One exception (phase 107, brief item 428): the picture that proves a CONFIRMED payment is not touched. The payment is a tax record the shop must keep for
 * 6 years after the tax year (we keep 7), and its proof picture is part of that record; the customer's other media are erased as before.
 */
export const mediaHandler: PrivacyHandler = {
  id: "message_media",
  tables: ["public.message_media"],

  async export(q: Queryable, ctx: PrivacyContext) {
    const { rows } = await q.query<Record<string, unknown>>(
      `select md.kind, md.mime, md.size_bytes, md.transcript, md.analysis, md.file_state, md.created_at
         from public.message_media md
        where md.shop_id = $1 and md.id in (
          select m.media_id from public.messages m join public.conversations c on c.shop_id = m.shop_id and c.id = m.conversation_id
           where m.shop_id = $1 and c.customer_id = $2 and m.media_id is not null)
        order by md.created_at, md.id`,
      [ctx.shopId, ctx.customerId],
    );
    return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, iso(v)])));
  },

  async erase(q: Queryable, ctx: PrivacyContext) {
    const res = await q.query(
      `update public.message_media
          set transcript = null,
              file_state = 'pending_delete',
              delete_requested_at = coalesce(delete_requested_at, $3),
              analysis = null
        where shop_id = $1 and (transcript is not null or analysis is not null or file_state = 'stored')
          and not exists (select 1 from public.payments p where p.shop_id = public.message_media.shop_id and p.proof_media_id = public.message_media.id and p.status in ('confirmed', 'partially_refunded', 'refunded'))
          and id in (
          select m.media_id from public.messages m join public.conversations c on c.shop_id = m.shop_id and c.id = m.conversation_id
           where m.shop_id = $1 and c.customer_id = $2 and m.media_id is not null)`,
      [ctx.shopId, ctx.customerId, ctx.now],
    );
    return { media_marked_for_file_deletion: res.rowCount ?? 0 };
  },
};
