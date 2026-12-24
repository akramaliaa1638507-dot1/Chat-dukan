/**
 * Phase 165: reads ONE Telegram `Update` (the JSON body of the webhook). Only what the inbox needs is read; every field is checked for its type and nothing is
 * trusted to exist. Facts (official Bot API, Update and Message types; the type pages were NOT re-read in this phase, check them in phase 166 before the first live test):
 * `update_id` (integer) and one update-type key such as `message`; a message has `message_id`, `date` (Unix seconds), `chat { id, type }`, optional `from { id, first_name,
 * last_name, username }` and either `text` or a media object (`photo`, `video`, `document`, `audio`, `voice`, `sticker` ...) with an optional `caption`.
 * Only PRIVATE chats are customer conversations. Groups, channels, edited messages, callback queries and every other update type are ignored (a shop that wants them needs its own phase).
 */
export type TelegramContentType = "text" | "image" | "video" | "document" | "audio";

export interface TelegramMessage {
  /** `<chat id>:<message id>`: Telegram's message ids are only unique inside one chat. */
  externalMessageId: string;
  /** The chat id as text (also the customer's id on Telegram; it is where replies go). */
  chatId: string;
  contentType: TelegramContentType;
  /** Text, or the caption with a marker, or a marker such as "[sticker]". */
  text: string;
  /** First and last name as the person shows them on Telegram. */
  name: string | null;
  /** The @username without the @, when the person has one. */
  username: string | null;
  sentAt: Date | null;
}

export type TelegramIgnoreReason =
  "not_a_message" | "not_private" | "from_bot" | "no_content" | "bad_shape";
export type TelegramExtract =
  | { kind: "message"; updateId: string; message: TelegramMessage }
  | { kind: "ignored"; updateId: string | null; reason: TelegramIgnoreReason };

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) ? v : null;

const MAX_TEXT = 4096;
const MEDIA: Record<string, { type: TelegramContentType; marker: string }> = {
  photo: { type: "image", marker: "[image]" },
  video: { type: "video", marker: "[video]" },
  video_note: { type: "video", marker: "[video]" },
  animation: { type: "video", marker: "[video]" },
  document: { type: "document", marker: "[document]" },
  audio: { type: "audio", marker: "[audio]" },
  voice: { type: "audio", marker: "[audio]" },
};
const OTHER_MARKERS = ["sticker", "location", "contact", "venue", "poll", "dice"] as const;

/** Never throws: a body that is not a Telegram update gives `ignored`. */
export function extractTelegram(body: unknown): TelegramExtract {
  const u = rec(body);
  const updateInt = u === null ? null : int(u["update_id"]);
  if (u === null || updateInt === null || updateInt < 0)
    return { kind: "ignored", updateId: null, reason: "bad_shape" };
  const updateId = String(updateInt);
  const m = rec(u["message"]);
  if (m === null) return { kind: "ignored", updateId, reason: "not_a_message" };

  const chat = rec(m["chat"]);
  const chatId = chat === null ? null : int(chat["id"]);
  const messageId = int(m["message_id"]);
  if (chat === null || chatId === null || messageId === null || messageId < 0)
    return { kind: "ignored", updateId, reason: "bad_shape" };
  if (chat["type"] !== "private") return { kind: "ignored", updateId, reason: "not_private" };

  const from = rec(m["from"]);
  if (from?.["is_bot"] === true) return { kind: "ignored", updateId, reason: "from_bot" };

  let contentType: TelegramContentType = "text";
  let text: string | null = str(m["text"]);
  if (text === null) {
    const caption = str(m["caption"]);
    const key = Object.keys(MEDIA).find((k) => m[k] !== undefined && m[k] !== null);
    if (key !== undefined) {
      const media = MEDIA[key]!;
      contentType = media.type;
      text = caption ? `${media.marker} ${caption}` : media.marker;
    } else {
      const other = OTHER_MARKERS.find((k) => m[k] !== undefined && m[k] !== null);
      if (other === undefined) return { kind: "ignored", updateId, reason: "no_content" };
      text = `[${other}]`;
    }
  }

  const first = str(from?.["first_name"]);
  const last = str(from?.["last_name"]);
  const name =
    [first, last]
      .filter((x): x is string => x !== null)
      .join(" ")
      .slice(0, 200) || null;
  const username = str(from?.["username"]);
  const date = int(m["date"]);
  return {
    kind: "message",
    updateId,
    message: {
      externalMessageId: `${chatId}:${messageId}`,
      chatId: String(chatId),
      contentType,
      text: text.slice(0, MAX_TEXT),
      name,
      username: username !== null && /^[A-Za-z0-9_]{1,64}$/.test(username) ? username : null,
      sentAt: date !== null && date > 0 && date < 4_102_444_800 ? new Date(date * 1000) : null,
    },
  };
}
