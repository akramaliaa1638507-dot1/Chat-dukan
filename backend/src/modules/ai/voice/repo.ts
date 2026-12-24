import type { Queryable } from "../../../db/pool.js";

/** One incoming message of the shop with the metadata of its file, as stored. No audio and no text of the customer's own is read here, only the transcript slot. */
export interface VoiceRow {
  id: string;
  conversation_id: string;
  direction: "in" | "out";
  sender_type: string;
  content_type: string;
  throttled: boolean;
  media_id: string | null;
  mime: string | null;
  size_bytes: string | number | null;
  file_state: string | null;
  storage_path: string | null;
  transcript: string | null;
}

export interface VoiceReads {
  /** One message of the shop by id (row level security), with its file row when there is one. Null when the message does not exist. */
  readVoice(q: Queryable, shopId: string, messageId: string): Promise<VoiceRow | null>;
  /** Writes the transcript once (only while it is empty, and only while the file is still stored: a person erased in the meantime keeps nothing). Returns false when there was nothing to write. */
  saveTranscript(
    q: Queryable,
    shopId: string,
    mediaId: string,
    transcript: string,
  ): Promise<boolean>;
}

export const pgVoiceReads: VoiceReads = {
  async readVoice(q, shopId, messageId) {
    const { rows } = await q.query<VoiceRow>(
      `select m.id, m.conversation_id, m.direction, m.sender_type, m.content_type, m.throttled, m.media_id,
              md.mime, md.size_bytes, md.file_state, md.storage_path, md.transcript
         from public.messages m
         left join public.message_media md on md.shop_id = m.shop_id and md.id = m.media_id
        where m.shop_id = $1 and m.id = $2`,
      [shopId, messageId],
    );
    return rows[0] ?? null;
  },

  async saveTranscript(q, shopId, mediaId, transcript) {
    const res = await q.query(
      "update public.message_media set transcript = $3 where shop_id = $1 and id = $2 and transcript is null and file_state = 'stored'",
      [shopId, mediaId, transcript],
    );
    return (res.rowCount ?? 0) === 1;
  },
};
