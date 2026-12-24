import type { Queryable } from "../../db/pool.js";
import type { RetentionTarget } from "./retention.js";

/** Rows per statement and statements per run: a shop with a huge backlog is finished over several days instead of locking tables. */
const BATCH = 5000;
const MAX_BATCHES = 20;

async function loop(step: () => Promise<number>): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const n = await step();
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

/**
 * Messages older than the shop's retention_chat_days, then the conversations that are older than that AND have no message left.
 * A conversation that a later phase links to an order must use ON DELETE SET NULL on that link, or this target fails for the shop
 * (the failure is reported, other targets still run; brief item 161).
 */
export const chatMessagesTarget: RetentionTarget = {
  id: "chat_messages",
  rule: { setting: "retention_chat_days" },
  async run(q: Queryable, ctx) {
    const messages = await loop(async () => {
      const res = await q.query(
        `delete from public.messages where id in (
           select id from public.messages where shop_id = $1 and created_at < $2 order by created_at limit ${BATCH})`,
        [ctx.shopId, ctx.cutoff],
      );
      return res.rowCount ?? 0;
    });
    const conversations = await loop(async () => {
      const res = await q.query(
        `delete from public.conversations c where c.id in (
           select c2.id from public.conversations c2
            where c2.shop_id = $1 and coalesce(c2.last_message_at, c2.created_at) < $2
              and not exists (select 1 from public.messages m where m.shop_id = c2.shop_id and m.conversation_id = c2.id)
            limit ${BATCH})`,
        [ctx.shopId, ctx.cutoff],
      );
      return res.rowCount ?? 0;
    });
    return messages + conversations;
  },
};

/**
 * Media older than retention_media_days: the transcript and the image analysis are blanked and the row is marked pending_delete. EXCEPT the picture that proves a CONFIRMED payment (phase 107, brief item 428): it stays as long as the payment record (tax law: 6 years after the tax year, so the shop keeps it 7 years). The file itself is removed
 * by the storage job of a later phase, which then deletes the row (brief item 154, open). The count is rows marked.
 */
export const chatMediaTarget: RetentionTarget = {
  id: "chat_media",
  rule: { setting: "retention_media_days" },
  async run(q: Queryable, ctx) {
    return loop(async () => {
      const res = await q.query(
        `update public.message_media
            set transcript = null, file_state = 'pending_delete', delete_requested_at = $3, analysis = null
          where id in (select md.id from public.message_media md where md.shop_id = $1 and md.file_state = 'stored' and md.created_at < $2
                          and not exists (select 1 from public.payments p where p.shop_id = md.shop_id and p.proof_media_id = md.id and p.status in ('confirmed', 'partially_refunded', 'refunded'))
                        order by md.created_at limit ${BATCH})`,
        [ctx.shopId, ctx.cutoff, ctx.now],
      );
      return res.rowCount ?? 0;
    });
  },
};
