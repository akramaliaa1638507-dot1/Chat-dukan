import type { Queryable } from "../../db/pool.js";

export type WhatsAppStatus = "sent" | "delivered" | "read" | "failed";

export interface SendJob {
  direction: "in" | "out";
  channel_key: string;
  content_type: string;
  text: string | null;
  delivery_status: string;
  external_message_id: string | null;
  last_inbound_at: Date | string | null;
  /** The customer's WhatsApp id (their number, digits). */
  recipient: string;
  integration_account_id: string | null;
  /** The shop's connected number (`phone_number_id`), when the conversation has an account. */
  phone_number_id: string | null;
  account_status: string | null;
  /** Phase 22D: set when the message was sent from a template. */
  template_name: string | null;
  template_language: string | null;
  template_status: string | null;
  template_params: string[] | null;
}

/** Runs on the Queryable of a job transaction of ONE shop (row level security). Nothing here calls an outside service. */
export interface SendRepo {
  load(q: Queryable, shopId: string, messageId: string): Promise<SendJob | null>;
  /** Stores the id Meta gave and moves queued to sent. False when the message was no longer queued (nothing changed). */
  markSent(q: Queryable, shopId: string, messageId: string, externalId: string): Promise<boolean>;
  /** Moves queued to failed with a short code. False when the message was no longer queued. */
  markFailed(q: Queryable, shopId: string, messageId: string, reason: string): Promise<boolean>;
  /** A report from Meta by message id. Only moves forward; an older or repeated report, or an id we do not know, changes nothing. */
  applyStatus(
    q: Queryable,
    shopId: string,
    externalId: string,
    status: WhatsAppStatus,
    reason: string | null,
  ): Promise<boolean>;
}

/** Which states a report may move FROM. The database trigger forbids going back; this keeps an out of order report from raising an error. */
const ALLOWED_FROM: Record<WhatsAppStatus, string[]> = {
  sent: ["queued"],
  delivered: ["queued", "sent"],
  read: ["queued", "sent", "delivered"],
  failed: ["queued", "sent", "delivered"],
};

export const pgSendRepo: SendRepo = {
  async load(q, shopId, messageId) {
    const { rows } = await q.query<SendJob>(
      `select m.direction, c.channel_key, m.content_type, m.text, m.delivery_status, m.external_message_id, c.last_inbound_at,
              ci.external_id as recipient, c.integration_account_id, a.external_account_id as phone_number_id, a.status as account_status,
              t.name as template_name, t.language_code as template_language, t.status as template_status, m.template_params
         from public.messages m
         join public.conversations c on c.shop_id = m.shop_id and c.id = m.conversation_id
         join public.channel_identities ci on ci.shop_id = c.shop_id and ci.id = c.channel_identity_id
         left join public.integration_accounts a on a.shop_id = c.shop_id and a.id = c.integration_account_id
         left join public.whatsapp_templates t on t.shop_id = m.shop_id and t.id = m.template_id
        where m.shop_id = $1 and m.id = $2`,
      [shopId, messageId],
    );
    return rows[0] ?? null;
  },

  async markSent(q, shopId, messageId, externalId) {
    const r = await q.query(
      "update public.messages set external_message_id = $3, delivery_status = 'sent' where shop_id = $1 and id = $2 and direction = 'out' and delivery_status = 'queued' and external_message_id is null",
      [shopId, messageId, externalId],
    );
    return (r.rowCount ?? 0) === 1;
  },

  async markFailed(q, shopId, messageId, reason) {
    const r = await q.query(
      "update public.messages set delivery_status = 'failed', failed_reason = $3 where shop_id = $1 and id = $2 and direction = 'out' and delivery_status = 'queued'",
      [shopId, messageId, reason],
    );
    return (r.rowCount ?? 0) === 1;
  },

  async applyStatus(q, shopId, externalId, status, reason) {
    const r = await q.query(
      `update public.messages
          set delivery_status = $3::text,
              delivered_at = case when $3::text in ('delivered', 'read') then coalesce(delivered_at, now()) else delivered_at end,
              read_at = case when $3::text = 'read' then coalesce(read_at, now()) else read_at end,
              failed_reason = case when $3::text = 'failed' then $4::text else failed_reason end
        where shop_id = $1 and external_message_id = $2 and direction = 'out' and delivery_status = any($5::text[])`,
      [shopId, externalId, status, reason, ALLOWED_FROM[status]],
    );
    return (r.rowCount ?? 0) > 0;
  },
};
