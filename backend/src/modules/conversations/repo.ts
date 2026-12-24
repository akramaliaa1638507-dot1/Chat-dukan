import type {
  AiMode,
  ConversationStatus,
  MessageContentType,
  MessageDeliveryStatus,
  MessageDirection,
  MessageSender,
} from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";
import { likePattern } from "../catalog/repo.js";

/** The channel identity already exists in this shop (constraint channel_identities_key): somebody stored it a moment ago. */
export class DuplicateIdentityError extends Error {
  constructor() {
    super("this channel identity already exists");
    this.name = "DuplicateIdentityError";
  }
}
/** The identity already has its conversation (constraint conversations_one_per_identity). */
export class DuplicateConversationError extends Error {
  constructor() {
    super("this identity already has a conversation");
    this.name = "DuplicateConversationError";
  }
}
/** The same external message id or client key was stored before (unique indexes messages_external_key, messages_client_key). */
export class DuplicateMessageError extends Error {
  constructor(readonly which: "external" | "client") {
    super("this message was already stored");
    this.name = "DuplicateMessageError";
  }
}

export interface ConversationRow {
  id: string;
  customer_id: string;
  customer_name: string | null;
  customer_phone: string | null;
  channel_key: string;
  integration_account_id: string | null;
  status: ConversationStatus;
  ai_mode: AiMode;
  assigned_membership_id: string | null;
  unread_count: number;
  language_code: string | null;
  last_message_at: string | null;
  last_inbound_at: string | null;
  created_at: string;
  last_message: {
    direction: MessageDirection;
    sender_type: MessageSender;
    content_type: MessageContentType;
    preview: string | null;
    created_at: string;
  } | null;
}

/** What the inbox shows about a picture (phase 32C). A HINT for the shop, never proof: no payment fields, nothing that confirms anything. */
export interface PictureHint {
  kind: "product_photo" | "payment_screenshot" | "document" | "other" | "unreadable";
  summary: string;
  needs_merchant: boolean;
}

const PICTURE_KINDS = [
  "product_photo",
  "payment_screenshot",
  "document",
  "other",
  "unreadable",
] as const;

/** Reads the stored `message_media.analysis` column defensively: anything unexpected gives null (the screen then shows nothing). */
export function toPictureHint(value: unknown): PictureHint | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const kind = PICTURE_KINDS.find((k) => k === v["kind"]);
  if (
    kind === undefined ||
    typeof v["needs_merchant"] !== "boolean" ||
    typeof v["summary"] !== "string"
  )
    return null;
  return { kind, summary: v["summary"].slice(0, 200), needs_merchant: v["needs_merchant"] };
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  direction: MessageDirection;
  sender_type: MessageSender;
  content_type: MessageContentType;
  text: string | null;
  media: {
    id: string;
    kind: string;
    mime: string;
    size_bytes: number;
    transcript: string | null;
    analysis: PictureHint | null;
  } | null;
  delivery_status: MessageDeliveryStatus;
  failed_reason: string | null;
  throttled: boolean;
  created_at: string;
}

export interface IdentityInfo {
  id: string;
  customer_id: string;
}

export interface NewMedia {
  kind: "image" | "audio" | "video" | "document" | "sticker";
  mime: string;
  sizeBytes: number;
  sha256: string | null;
  storagePath: string;
  transcript: string | null;
}

export interface NewMessage {
  conversationId: string;
  direction: MessageDirection;
  senderType: MessageSender;
  senderMembershipId: string | null;
  externalMessageId: string | null;
  clientKey: string | null;
  contentType: MessageContentType;
  text: string | null;
  mediaId: string | null;
  languageCode: string | null;
  deliveryStatus: MessageDeliveryStatus;
  throttled: boolean;
  /** Phase 22D: a message sent from a WhatsApp template. Both or neither. */
  templateId?: string | null;
  templateParams?: string[] | null;
}

export interface ConversationFilter {
  status?: ConversationStatus;
  assignedMembershipId?: string;
  unassigned?: boolean;
  unread?: boolean;
  search?: string;
  limit: number;
  offset: number;
}

export interface ConversationPatch {
  status?: ConversationStatus;
  aiMode?: AiMode;
  assignedMembershipId?: string | null;
  unreadCount?: number;
  integrationAccountId?: string | null;
  languageCode?: string | null;
}

/**
 * Storage for the conversations and messages of ONE shop. Every function runs on the Queryable of an open shop (or job)
 * transaction with row level security on. The inbox order, the unread count and the re-opening of a closed thread are done by the
 * trigger of migration 17 in the same statement as a message insert, so none of the functions below touch them.
 */
export interface ConversationsRepo {
  list(
    q: Queryable,
    shopId: string,
    f: ConversationFilter,
  ): Promise<{ rows: ConversationRow[]; total: number }>;
  get(q: Queryable, shopId: string, id: string): Promise<ConversationRow | null>;
  /** Locks the conversation row until the transaction ends (a reply and a status change never interleave). */
  lock(q: Queryable, shopId: string, id: string): Promise<boolean>;
  update(q: Queryable, shopId: string, id: string, patch: ConversationPatch): Promise<void>;

  /** Newest first. `beforeId` is the oldest message the caller already has. Returns up to limit + 1 rows so the caller sees whether more exist. */
  listMessages(
    q: Queryable,
    shopId: string,
    conversationId: string,
    beforeId: string | null,
    limit: number,
  ): Promise<MessageRow[] | "bad_cursor">;
  findMessageByClientKey(
    q: Queryable,
    shopId: string,
    conversationId: string,
    key: string,
  ): Promise<MessageRow | null>;
  /** Throws DuplicateMessageError. */
  insertMessage(q: Queryable, shopId: string, m: NewMessage): Promise<MessageRow>;
  insertMedia(q: Queryable, shopId: string, m: NewMedia): Promise<string>;

  /** The member row of the signed-in person in this shop (active only). */
  membershipOf(q: Queryable, shopId: string, userId: string): Promise<{ id: string } | null>;
  /** Is this an active member who may read conversations? Used before an assignment. */
  canHandle(q: Queryable, shopId: string, membershipId: string): Promise<boolean>;

  // --- inbound path (worker): find or create the identity and the thread
  findIdentity(
    q: Queryable,
    shopId: string,
    channelKey: string,
    externalId: string,
  ): Promise<IdentityInfo | null>;
  /** Throws DuplicateIdentityError. */
  insertIdentity(
    q: Queryable,
    shopId: string,
    customerId: string,
    channelKey: string,
    externalId: string,
    handle: string | null,
  ): Promise<IdentityInfo>;
  updateIdentityHandle(
    q: Queryable,
    shopId: string,
    identityId: string,
    handle: string,
  ): Promise<void>;
  findConversationIdByIdentity(
    q: Queryable,
    shopId: string,
    identityId: string,
  ): Promise<string | null>;
  /** Throws DuplicateConversationError. */
  insertConversation(
    q: Queryable,
    shopId: string,
    c: {
      customerId: string;
      identityId: string;
      channelKey: string;
      integrationAccountId: string | null;
      languageCode: string | null;
    },
  ): Promise<string>;
  findMessageByExternalId(
    q: Queryable,
    shopId: string,
    conversationId: string,
    externalId: string,
  ): Promise<{ id: string } | null>;
  /** Sets customer_id on a stored provider event (private.link_webhook_event_customer). False when the event is not this shop's or names another customer. */
  linkWebhookEvent(q: Queryable, eventId: string, customerId: string): Promise<boolean>;
}

// ---------------------------------------------------------------- Postgres

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));

function pgCode(err: unknown): { code?: string; constraint?: string } {
  return typeof err === "object" && err !== null
    ? (err as { code?: string; constraint?: string })
    : {};
}

interface ConversationDb {
  id: string;
  customer_id: string;
  customer_name: string | null;
  customer_phone: string | null;
  channel_key: string;
  integration_account_id: string | null;
  status: ConversationStatus;
  ai_mode: AiMode;
  assigned_membership_id: string | null;
  unread_count: number;
  language_code: string | null;
  last_message_at: Date | string | null;
  last_inbound_at: Date | string | null;
  created_at: Date | string;
  lm_direction: MessageDirection | null;
  lm_sender: MessageSender | null;
  lm_content: MessageContentType | null;
  lm_preview: string | null;
  lm_at: Date | string | null;
}

const CONVERSATION_SELECT = `select c.id, c.customer_id, cu.display_name as customer_name, cu.phone_e164 as customer_phone, c.channel_key, c.integration_account_id,
       c.status, c.ai_mode, c.assigned_membership_id, c.unread_count, c.language_code, c.last_message_at, c.last_inbound_at, c.created_at,
       lm.direction as lm_direction, lm.sender_type as lm_sender, lm.content_type as lm_content, left(lm.text, 120) as lm_preview, lm.created_at as lm_at
  from public.conversations c
  join public.customers cu on cu.shop_id = c.shop_id and cu.id = c.customer_id
  left join lateral (
    select m.direction, m.sender_type, m.content_type, m.text, m.created_at
      from public.messages m
     where m.shop_id = c.shop_id and m.conversation_id = c.id
     order by m.created_at desc, m.id desc
     limit 1
  ) lm on true`;

const toConversation = (r: ConversationDb): ConversationRow => ({
  id: r.id,
  customer_id: r.customer_id,
  customer_name: r.customer_name,
  customer_phone: r.customer_phone,
  channel_key: r.channel_key,
  integration_account_id: r.integration_account_id,
  status: r.status,
  ai_mode: r.ai_mode,
  assigned_membership_id: r.assigned_membership_id,
  unread_count: Number(r.unread_count),
  language_code: r.language_code,
  last_message_at: isoOrNull(r.last_message_at),
  last_inbound_at: isoOrNull(r.last_inbound_at),
  created_at: iso(r.created_at),
  last_message:
    r.lm_direction === null || r.lm_sender === null || r.lm_content === null || r.lm_at === null
      ? null
      : {
          direction: r.lm_direction,
          sender_type: r.lm_sender,
          content_type: r.lm_content,
          preview: r.lm_preview,
          created_at: iso(r.lm_at),
        },
});

interface MessageDb {
  id: string;
  conversation_id: string;
  direction: MessageDirection;
  sender_type: MessageSender;
  content_type: MessageContentType;
  text: string | null;
  delivery_status: MessageDeliveryStatus;
  failed_reason: string | null;
  throttled: boolean;
  created_at: Date | string;
  media_id: string | null;
  media_kind: string | null;
  media_mime: string | null;
  media_size: string | number | null;
  media_transcript: string | null;
  media_analysis: unknown;
}

const MESSAGE_SELECT = `select m.id, m.conversation_id, m.direction, m.sender_type, m.content_type, m.text, m.delivery_status, m.failed_reason, m.throttled, m.created_at,
       md.id as media_id, md.kind as media_kind, md.mime as media_mime, md.size_bytes as media_size, md.transcript as media_transcript, md.analysis as media_analysis
  from public.messages m
  left join public.message_media md on md.shop_id = m.shop_id and md.id = m.media_id`;

const toMessage = (r: MessageDb): MessageRow => ({
  id: r.id,
  conversation_id: r.conversation_id,
  direction: r.direction,
  sender_type: r.sender_type,
  content_type: r.content_type,
  text: r.text,
  media:
    r.media_id === null || r.media_kind === null || r.media_mime === null
      ? null
      : {
          id: r.media_id,
          kind: r.media_kind,
          mime: r.media_mime,
          size_bytes: Number(r.media_size ?? 0),
          transcript: r.media_transcript,
          analysis: toPictureHint(r.media_analysis),
        },
  delivery_status: r.delivery_status,
  failed_reason: r.failed_reason,
  throttled: r.throttled,
  created_at: iso(r.created_at),
});

async function messageById(q: Queryable, shopId: string, id: string): Promise<MessageRow> {
  const { rows } = await q.query<MessageDb>(
    `${MESSAGE_SELECT} where m.shop_id = $1 and m.id = $2`,
    [shopId, id],
  );
  return toMessage(rows[0] as MessageDb);
}

export const pgConversationsRepo: ConversationsRepo = {
  async list(q, shopId, f) {
    const values: unknown[] = [shopId];
    const where = ["c.shop_id = $1"];
    if (f.status) {
      values.push(f.status);
      where.push(`c.status = $${values.length}`);
    }
    if (f.assignedMembershipId) {
      values.push(f.assignedMembershipId);
      where.push(`c.assigned_membership_id = $${values.length}`);
    }
    if (f.unassigned === true) where.push("c.assigned_membership_id is null");
    if (f.unread === true) where.push("c.unread_count > 0");
    if (f.search) {
      values.push(likePattern(f.search));
      const n = values.length;
      where.push(
        `(cu.display_name ilike $${n} escape '\\' or cu.phone_e164 ilike $${n} escape '\\')`,
      );
    }
    const clause = where.join(" and ");
    const total = await q.query<{ n: string }>(
      `select count(*) as n from public.conversations c join public.customers cu on cu.shop_id = c.shop_id and cu.id = c.customer_id where ${clause}`,
      values,
    );
    values.push(f.limit, f.offset);
    const { rows } = await q.query<ConversationDb>(
      `${CONVERSATION_SELECT} where ${clause} order by c.last_message_at desc nulls last, c.id limit $${values.length - 1} offset $${values.length}`,
      values,
    );
    return { total: Number(total.rows[0]?.n ?? 0), rows: rows.map(toConversation) };
  },

  async get(q, shopId, id) {
    const { rows } = await q.query<ConversationDb>(
      `${CONVERSATION_SELECT} where c.shop_id = $1 and c.id = $2`,
      [shopId, id],
    );
    return rows[0] ? toConversation(rows[0]) : null;
  },

  async lock(q, shopId, id) {
    const { rows } = await q.query(
      "select 1 from public.conversations where shop_id = $1 and id = $2 for update",
      [shopId, id],
    );
    return rows.length > 0;
  },

  async update(q, shopId, id, p) {
    const sets: string[] = [];
    const values: unknown[] = [shopId, id];
    const add = (col: string, v: unknown) => {
      values.push(v);
      sets.push(`${col} = $${values.length}`);
    };
    if (p.status !== undefined) {
      add("status", p.status);
      sets.push(
        `closed_at = case when $${values.length} = 'closed' then coalesce(closed_at, now()) else null end`,
      );
    }
    if (p.aiMode !== undefined) add("ai_mode", p.aiMode);
    if (p.assignedMembershipId !== undefined) add("assigned_membership_id", p.assignedMembershipId);
    if (p.unreadCount !== undefined) add("unread_count", p.unreadCount);
    if (p.integrationAccountId !== undefined) add("integration_account_id", p.integrationAccountId);
    if (p.languageCode !== undefined) add("language_code", p.languageCode);
    if (sets.length === 0) return;
    await q.query(
      `update public.conversations set ${sets.join(", ")} where shop_id = $1 and id = $2`,
      values,
    );
  },

  async listMessages(q, shopId, conversationId, beforeId, limit) {
    const values: unknown[] = [shopId, conversationId];
    let cursor = "";
    if (beforeId !== null) {
      const at = await q.query<{ created_at: Date | string }>(
        "select created_at from public.messages where shop_id = $1 and conversation_id = $2 and id = $3",
        [shopId, conversationId, beforeId],
      );
      if (!at.rows[0]) return "bad_cursor";
      values.push(at.rows[0].created_at, beforeId);
      cursor = `and (m.created_at, m.id) < ($3, $4::uuid)`;
    }
    values.push(limit + 1);
    const { rows } = await q.query<MessageDb>(
      `${MESSAGE_SELECT} where m.shop_id = $1 and m.conversation_id = $2 ${cursor} order by m.created_at desc, m.id desc limit $${values.length}`,
      values,
    );
    return rows.map(toMessage);
  },

  async findMessageByClientKey(q, shopId, conversationId, key) {
    const { rows } = await q.query<MessageDb>(
      `${MESSAGE_SELECT} where m.shop_id = $1 and m.conversation_id = $2 and m.client_key = $3`,
      [shopId, conversationId, key],
    );
    return rows[0] ? toMessage(rows[0]) : null;
  },

  async insertMessage(q, shopId, m) {
    try {
      const { rows } = await q.query<{ id: string }>(
        `insert into public.messages
           (shop_id, conversation_id, direction, sender_type, sender_membership_id, external_message_id, client_key, content_type, text, media_id, language_code, delivery_status, throttled, template_id, template_params)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb) returning id`,
        [
          shopId,
          m.conversationId,
          m.direction,
          m.senderType,
          m.senderMembershipId,
          m.externalMessageId,
          m.clientKey,
          m.contentType,
          m.text,
          m.mediaId,
          m.languageCode,
          m.deliveryStatus,
          m.throttled,
          m.templateId ?? null,
          m.templateParams ? JSON.stringify(m.templateParams) : null,
        ],
      );
      return await messageById(q, shopId, (rows[0] as { id: string }).id);
    } catch (err) {
      const e = pgCode(err);
      if (e.code === "23505" && e.constraint === "messages_external_key")
        throw new DuplicateMessageError("external");
      if (e.code === "23505" && e.constraint === "messages_client_key")
        throw new DuplicateMessageError("client");
      throw err;
    }
  },

  async insertMedia(q, shopId, m) {
    const { rows } = await q.query<{ id: string }>(
      `insert into public.message_media (shop_id, kind, mime, size_bytes, sha256, storage_path, transcript)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [shopId, m.kind, m.mime, m.sizeBytes, m.sha256, m.storagePath, m.transcript],
    );
    return (rows[0] as { id: string }).id;
  },

  async membershipOf(q, shopId, userId) {
    const { rows } = await q.query<{ id: string }>(
      "select id from public.memberships where shop_id = $1 and user_id = $2 and status = 'active'",
      [shopId, userId],
    );
    return rows[0] ?? null;
  },

  async canHandle(q, shopId, membershipId) {
    const { rows } = await q.query(
      `select 1 from public.memberships m
         join public.role_permissions rp on rp.role_id = m.role_id
        where m.shop_id = $1 and m.id = $2 and m.status = 'active' and rp.permission_key = 'conversations.read'`,
      [shopId, membershipId],
    );
    return rows.length > 0;
  },

  async findIdentity(q, shopId, channelKey, externalId) {
    const { rows } = await q.query<IdentityInfo>(
      "select id, customer_id from public.channel_identities where shop_id = $1 and channel_key = $2 and external_id = $3",
      [shopId, channelKey, externalId],
    );
    return rows[0] ?? null;
  },

  async insertIdentity(q, shopId, customerId, channelKey, externalId, handle) {
    try {
      const { rows } = await q.query<IdentityInfo>(
        "insert into public.channel_identities (shop_id, customer_id, channel_key, external_id, handle) values ($1, $2, $3, $4, $5) returning id, customer_id",
        [shopId, customerId, channelKey, externalId, handle],
      );
      return rows[0] as IdentityInfo;
    } catch (err) {
      if (pgCode(err).code === "23505" && pgCode(err).constraint === "channel_identities_key")
        throw new DuplicateIdentityError();
      throw err;
    }
  },

  async updateIdentityHandle(q, shopId, identityId, handle) {
    await q.query(
      "update public.channel_identities set handle = $3 where shop_id = $1 and id = $2 and handle is distinct from $3",
      [shopId, identityId, handle],
    );
  },

  async findConversationIdByIdentity(q, shopId, identityId) {
    const { rows } = await q.query<{ id: string }>(
      "select id from public.conversations where shop_id = $1 and channel_identity_id = $2",
      [shopId, identityId],
    );
    return rows[0]?.id ?? null;
  },

  async insertConversation(q, shopId, c) {
    try {
      const { rows } = await q.query<{ id: string }>(
        `insert into public.conversations (shop_id, customer_id, channel_identity_id, channel_key, integration_account_id, language_code)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [shopId, c.customerId, c.identityId, c.channelKey, c.integrationAccountId, c.languageCode],
      );
      return (rows[0] as { id: string }).id;
    } catch (err) {
      if (
        pgCode(err).code === "23505" &&
        pgCode(err).constraint === "conversations_one_per_identity"
      )
        throw new DuplicateConversationError();
      throw err;
    }
  },

  async findMessageByExternalId(q, shopId, conversationId, externalId) {
    const { rows } = await q.query<{ id: string }>(
      "select id from public.messages where shop_id = $1 and conversation_id = $2 and external_message_id = $3",
      [shopId, conversationId, externalId],
    );
    return rows[0] ?? null;
  },

  async linkWebhookEvent(q, eventId, customerId) {
    const { rows } = await q.query<{ ok: boolean }>(
      "select private.link_webhook_event_customer($1, $2) as ok",
      [eventId, customerId],
    );
    return rows[0]?.ok === true;
  },
};
