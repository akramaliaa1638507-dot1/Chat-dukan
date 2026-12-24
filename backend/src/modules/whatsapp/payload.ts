import type { MessageContentType } from "@chatdukan/shared";

/**
 * Reads the body Meta sends to the WhatsApp webhook (WhatsApp Cloud API). Only the parts phase 22A needs are read; everything else is
 * ignored. The body is signed by Meta but still treated as data: every field is checked for its type, nothing is trusted to exist.
 * Shape (verified from public guides, to be checked against Meta's own documentation, brief item 203):
 *   { object: "whatsapp_business_account", entry: [{ id, changes: [{ field, value: { metadata: { phone_number_id },
 *     contacts: [{ wa_id, profile: { name } }], messages: [{ id, from, timestamp, type, ... }], statuses: [...] } }] }] }
 */

export interface WhatsAppMessage {
  /** The message id (starts with "wamid."). */
  externalMessageId: string;
  /** The sender's WhatsApp id (their number, digits only). */
  from: string;
  contentType: MessageContentType;
  /** Text, caption, or a marker such as "[image]" when the content itself is not downloaded yet (phase 22B). */
  text: string;
  /** The profile name the sender shows on WhatsApp. */
  name: string | null;
  sentAt: Date | null;
}

export interface WhatsAppStatusReport {
  /** The id of OUR message (the one Meta gave when it accepted the send). */
  externalMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  /** For `failed`: a short code such as "meta_131047" (digits of Meta's error code only), else null. */
  reason: string | null;
}

export interface WhatsAppExtract {
  /** The distinct `phone_number_id` values in the body (normally one). */
  phoneNumberIds: string[];
  hasMessages: boolean;
  hasStatuses: boolean;
  /** The `field` of the first change (for example "messages"), for events that carry neither messages nor statuses. */
  firstField: string | null;
  messages: WhatsAppMessage[];
  statuses: WhatsAppStatusReport[];
}

const EMPTY: WhatsAppExtract = {
  phoneNumberIds: [],
  hasMessages: false,
  hasStatuses: false,
  firstField: null,
  messages: [],
  statuses: [],
};

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

const TYPE_NAME = /^[a-z_]{1,30}$/;
const DIGITS = /^[0-9]{5,20}$/;

function mapMessage(
  m: Record<string, unknown>,
  names: Map<string, string>,
): WhatsAppMessage | null {
  const id = str(m["id"]);
  const from = str(m["from"]);
  const type = str(m["type"]);
  if (!id || id.length > 200 || !from || !DIGITS.test(from) || !type) return null;

  let contentType: MessageContentType = "text";
  let text: string | null = null;
  switch (type) {
    case "text":
      text = str(rec(m["text"])?.["body"]);
      break;
    case "interactive": {
      const i = rec(m["interactive"]);
      text =
        str(rec(i?.["button_reply"])?.["title"]) ??
        str(rec(i?.["list_reply"])?.["title"]) ??
        "[interactive]";
      break;
    }
    case "button":
      text = str(rec(m["button"])?.["text"]) ?? "[button]";
      break;
    case "image":
    case "video":
    case "document": {
      contentType = type;
      const caption = str(rec(m[type])?.["caption"]);
      text = caption ? `[${type}] ${caption}` : `[${type}]`;
      break;
    }
    case "audio":
      contentType = "audio";
      text = "[audio]";
      break;
    case "reaction":
    case "system":
      // A reaction or a system notice is not a message the merchant must answer.
      return null;
    default:
      // Sticker, location, contacts, order and anything new: stored as a marker so the merchant sees that something arrived.
      text = `[${TYPE_NAME.test(type) ? type : "unknown"}]`;
  }
  if (text === null) return null;

  const ts = str(m["timestamp"]);
  const sentAt = ts && /^\d{1,12}$/.test(ts) ? new Date(Number(ts) * 1000) : null;
  return { externalMessageId: id, from, contentType, text, name: names.get(from) ?? null, sentAt };
}

const STATUS_NAMES = ["sent", "delivered", "read", "failed"] as const;

function mapStatus(s: Record<string, unknown>): WhatsAppStatusReport | null {
  const id = str(s["id"]);
  const name = STATUS_NAMES.find((n) => n === s["status"]);
  if (!id || id.length > 200 || !name) return null;
  const code = rec(arr(s["errors"])[0])?.["code"];
  const reason =
    name === "failed"
      ? typeof code === "number" && Number.isInteger(code) && code >= 0 && code < 10_000_000
        ? `meta_${code}`
        : "meta_error"
      : null;
  return { externalMessageId: id, status: name, reason };
}

/** Never throws: a body that is not a WhatsApp event gives an empty result. */
export function extractWhatsApp(payload: unknown): WhatsAppExtract {
  const root = rec(payload);
  if (!root || root["object"] !== "whatsapp_business_account") return EMPTY;

  const ids = new Set<string>();
  const messages: WhatsAppMessage[] = [];
  const statuses: WhatsAppStatusReport[] = [];
  let hasMessages = false;
  let hasStatuses = false;
  let firstField: string | null = null;

  for (const entry of arr(root["entry"])) {
    for (const change of arr(rec(entry)?.["changes"])) {
      const c = rec(change);
      if (!c) continue;
      firstField ??= str(c["field"]);
      const value = rec(c["value"]);
      if (!value) continue;
      const phoneId = str(rec(value["metadata"])?.["phone_number_id"]);
      if (phoneId && phoneId.length <= 200) ids.add(phoneId);

      const names = new Map<string, string>();
      for (const contact of arr(value["contacts"])) {
        const ct = rec(contact);
        const waId = str(ct?.["wa_id"]);
        const name = str(rec(ct?.["profile"])?.["name"]);
        if (waId && name) names.set(waId, name);
      }
      const raw = arr(value["messages"]);
      if (raw.length > 0) hasMessages = true;
      const rawStatuses = arr(value["statuses"]);
      if (rawStatuses.length > 0) hasStatuses = true;
      for (const item of rawStatuses) {
        const st = rec(item);
        const mapped = st ? mapStatus(st) : null;
        if (mapped) statuses.push(mapped);
      }
      for (const item of raw) {
        const m = rec(item);
        const mapped = m ? mapMessage(m, names) : null;
        if (mapped) messages.push(mapped);
      }
    }
  }
  return { phoneNumberIds: [...ids], hasMessages, hasStatuses, firstField, messages, statuses };
}
