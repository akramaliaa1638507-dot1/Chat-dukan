import type { Queryable } from "../../db/pool.js";

/** Thrown inside a transaction when the message got its file in the meantime: the transaction rolls back and the caller treats it as done. */
export class MediaAlreadyAttachedError extends Error {
  override readonly name = "MediaAlreadyAttachedError";
}

export interface NewMessageMedia {
  kind: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  storagePath: string;
}

export interface LinkRow {
  kind: string;
  mime: string;
  size_bytes: string | number;
  storage_path: string;
  file_state: string;
}

export interface PendingRow {
  id: string;
  storage_path: string;
}

/** The statements of phase 22F-2 (migration 23 made them possible). Every one runs inside a transaction of ONE shop (row level security). */
export interface MediaRepo {
  /** An incoming message of this shop: does it already have its file? Null when there is no such message. */
  findInbound(
    q: Queryable,
    shopId: string,
    messageId: string,
  ): Promise<{ media_id: string | null } | null>;
  /** Writes the media row and points the message at it, once. Throws MediaAlreadyAttachedError when the message already has a file. */
  attach(q: Queryable, shopId: string, messageId: string, media: NewMessageMedia): Promise<string>;
  /** The file of one message of one conversation, for a link. Null when there is none. */
  forLink(
    q: Queryable,
    shopId: string,
    conversationId: string,
    messageId: string,
  ): Promise<LinkRow | null>;
  listPending(q: Queryable, shopId: string, limit: number): Promise<PendingRow[]>;
  /** pending_delete to deleted (the system only; the database refuses anyone else). */
  markDeleted(q: Queryable, shopId: string, id: string): Promise<boolean>;
  /** Removes the rows of deleted files that no message points at. Returns how many. */
  dropOrphans(q: Queryable, shopId: string, ids: string[]): Promise<number>;
  /** Shop ids that have files to delete (worker only, a transaction with no shop). */
  shopsWithPending(q: Queryable, after: string | null, limit: number): Promise<string[]>;
}

export const pgMediaRepo: MediaRepo = {
  async findInbound(q, shopId, messageId) {
    const { rows } = await q.query<{ media_id: string | null }>(
      "select media_id from public.messages where shop_id = $1 and id = $2 and direction = 'in'",
      [shopId, messageId],
    );
    return rows[0] ?? null;
  },

  async attach(q, shopId, messageId, m) {
    const ins = await q.query<{ id: string }>(
      `insert into public.message_media (shop_id, kind, mime, size_bytes, sha256, storage_path)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [shopId, m.kind, m.mime, m.sizeBytes, m.sha256, m.storagePath],
    );
    const id = ins.rows[0]?.id;
    if (!id) throw new Error("media row was not written");
    const upd = await q.query(
      "update public.messages set media_id = $3 where shop_id = $1 and id = $2 and media_id is null and direction = 'in'",
      [shopId, messageId, id],
    );
    if ((upd.rowCount ?? 0) !== 1)
      throw new MediaAlreadyAttachedError("the message already has a file");
    return id;
  },

  async forLink(q, shopId, conversationId, messageId) {
    const { rows } = await q.query<LinkRow>(
      `select md.kind, md.mime, md.size_bytes, md.storage_path, md.file_state
         from public.messages m
         join public.message_media md on md.shop_id = m.shop_id and md.id = m.media_id
        where m.shop_id = $1 and m.conversation_id = $2 and m.id = $3`,
      [shopId, conversationId, messageId],
    );
    return rows[0] ?? null;
  },

  async listPending(q, shopId, limit) {
    const { rows } = await q.query<PendingRow>(
      "select id, storage_path from public.message_media where shop_id = $1 and file_state = 'pending_delete' order by delete_requested_at, id limit $2",
      [shopId, limit],
    );
    return rows;
  },

  async markDeleted(q, shopId, id) {
    const res = await q.query(
      "update public.message_media set file_state = 'deleted' where shop_id = $1 and id = $2 and file_state = 'pending_delete'",
      [shopId, id],
    );
    return (res.rowCount ?? 0) === 1;
  },

  async dropOrphans(q, shopId, ids) {
    if (ids.length === 0) return 0;
    const res = await q.query(
      `delete from public.message_media md
        where md.shop_id = $1 and md.id = any($2::uuid[]) and md.file_state = 'deleted'
          and not exists (select 1 from public.messages m where m.shop_id = md.shop_id and m.media_id = md.id)`,
      [shopId, ids],
    );
    return res.rowCount ?? 0;
  },

  async shopsWithPending(q, after, limit) {
    const { rows } = await q.query<{ shop_id: string }>(
      "select shop_id from private.list_shops_with_pending_media($1, $2)",
      [after, limit],
    );
    return rows.map((r) => r.shop_id);
  },
};
