import type { Queryable } from "../../../db/pool.js";
import type { SettledImage } from "./settle.js";

/** One incoming message of the shop with the metadata of its file and its stored analysis. The picture itself is never read here. */
export interface ImageRow {
  id: string;
  conversation_id: string;
  direction: "in" | "out";
  sender_type: string;
  content_type: string;
  throttled: boolean;
  /** "[image]" or "[image] <caption>" (phase 22B). */
  text: string | null;
  media_id: string | null;
  mime: string | null;
  size_bytes: string | number | null;
  file_state: string | null;
  storage_path: string | null;
  analysis: unknown;
}

export interface ImageReads {
  /** One message of the shop by id (row level security), with its file row when there is one. Null when the message does not exist. */
  readImage(q: Queryable, shopId: string, messageId: string): Promise<ImageRow | null>;
  /** Writes the analysis once (only while it is empty, and only while the file is still stored: a person erased in the meantime keeps nothing). Returns false when nothing was written. */
  saveAnalysis(
    q: Queryable,
    shopId: string,
    mediaId: string,
    analysis: SettledImage,
  ): Promise<boolean>;
}

export const pgImageReads: ImageReads = {
  async readImage(q, shopId, messageId) {
    const { rows } = await q.query<ImageRow>(
      `select m.id, m.conversation_id, m.direction, m.sender_type, m.content_type, m.throttled, m.text, m.media_id,
              md.mime, md.size_bytes, md.file_state, md.storage_path, md.analysis
         from public.messages m
         left join public.message_media md on md.shop_id = m.shop_id and md.id = m.media_id
        where m.shop_id = $1 and m.id = $2`,
      [shopId, messageId],
    );
    return rows[0] ?? null;
  },

  async saveAnalysis(q, shopId, mediaId, analysis) {
    const res = await q.query(
      "update public.message_media set analysis = $3::jsonb where shop_id = $1 and id = $2 and analysis is null and file_state = 'stored'",
      [shopId, mediaId, JSON.stringify(analysis)],
    );
    return (res.rowCount ?? 0) === 1;
  },
};
