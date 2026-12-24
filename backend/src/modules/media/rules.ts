/**
 * The rules for customer files (phase 22F-2). Facts about WhatsApp media are from public guides and NOT yet checked against Meta's own
 * documentation (brief item 230). Everything here fails closed: a file that does not pass is not stored, and the message keeps its text
 * marker such as "[image]".
 */
export type MediaKind = "image" | "audio" | "video" | "document";

const MB = 1024 * 1024;
/**
 * The largest file we download, per kind. Meta allows more for documents (100 MB); we stop at 25 MB because the whole file is held in
 * memory while it is checked and uploaded. The database allows up to 100 MB (message_media.size_bytes).
 */
export const MEDIA_MAX_BYTES: Readonly<Record<MediaKind, number>> = {
  image: 5 * MB,
  audio: 16 * MB,
  video: 16 * MB,
  document: 25 * MB,
};

/** Only these types are stored. No html, svg or script: a customer file is never rendered by our own pages. */
const ALLOWED_MIME: Readonly<Record<MediaKind, readonly string[]>> = {
  image: ["image/jpeg", "image/png", "image/webp"],
  audio: ["audio/aac", "audio/mp4", "audio/mpeg", "audio/amr", "audio/ogg"],
  video: ["video/mp4", "video/3gpp"],
  document: [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "text/plain",
  ],
};

/** "audio/ogg; codecs=opus" becomes "audio/ogg". */
export function normalizeMime(raw: string): string {
  return (raw.split(";")[0] ?? "").trim().toLowerCase();
}

export function isAllowedMime(kind: MediaKind, mime: string): boolean {
  return ALLOWED_MIME[kind].includes(normalizeMime(mime));
}

/** One file per message: the same path on a retry, so a repeated upload replaces the file and leaves no orphan. The first part is the shop id (the database checks it). */
export function mediaPath(shopId: string, messageId: string): string {
  return `${shopId}/${messageId}`;
}

/** How long a link for the screens works. Short on purpose: a copied link dies soon. */
export const SIGNED_LINK_SECONDS = 300;
