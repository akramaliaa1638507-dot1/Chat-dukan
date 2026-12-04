import type { InboundMediaRef } from "../media/download.js";

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

const KINDS = ["image", "audio", "video", "document"] as const;
const MEDIA_ID = /^[0-9]{1,40}$/;

/**
 * The file ids of the incoming messages of one WhatsApp body (phase 22F-2), by the message's own id. Kept apart from `extractWhatsApp` on
 * purpose: that function and its tests stay as they are. Never throws; a message without a usable file id is simply not in the map
 * (stickers are not downloaded in this phase).
 */
export function extractWhatsAppMedia(payload: unknown): Map<string, InboundMediaRef> {
  const out = new Map<string, InboundMediaRef>();
  const root = rec(payload);
  if (!root || root["object"] !== "whatsapp_business_account") return out;
  for (const entry of arr(root["entry"])) {
    for (const change of arr(rec(entry)?.["changes"])) {
      for (const item of arr(rec(rec(change)?.["value"])?.["messages"])) {
        const m = rec(item);
        const id = str(m?.["id"]);
        const type = KINDS.find((k) => k === m?.["type"]);
        if (!m || !id || id.length > 200 || !type) continue;
        const mediaId = str(rec(m[type])?.["id"]);
        if (mediaId && MEDIA_ID.test(mediaId)) out.set(id, { kind: type, mediaId });
      }
    }
  }
  return out;
}
