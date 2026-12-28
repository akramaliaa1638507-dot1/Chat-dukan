/** Pure rules for Instagram and Messenger (phase 220, docs/22). NOT WIRED. */
export type MetaChannel = "messenger" | "instagram";

export type MetaInbound = {
  channel: MetaChannel;
  /** Page id (Messenger) or Instagram account id: tells us which shop. */
  accountId: string;
  /** The person, as an id scoped to that account. Not a phone number or a name. */
  senderId: string;
  messageId: string;
  text: string;
  sentAtMs: number;
};

const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const id = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 512 ? v : null);

/** Text messages from people only. Our own echoes, attachments and other events are skipped. Call AFTER the signature check. */
export function parseMetaPayload(payload: unknown): MetaInbound[] {
  const root = record(payload);
  const channel: MetaChannel | null = root["object"] === "page" ? "messenger" : root["object"] === "instagram" ? "instagram" : null;
  if (!channel) return [];
  const out: MetaInbound[] = [];
  for (const rawEntry of list(root["entry"])) {
    const entry = record(rawEntry);
    const accountId = id(entry["id"]);
    if (!accountId) continue;
    for (const rawEvent of list(entry["messaging"])) {
      const event = record(rawEvent);
      const message = record(event["message"]);
      const senderId = id(record(event["sender"])["id"]);
      const messageId = id(message["mid"]);
      const text = typeof message["text"] === "string" ? message["text"].split("\u0000").join("").trim().slice(0, 4000) : "";
      const sentAtMs = event["timestamp"];
      if (message["is_echo"] === true || !senderId || senderId === accountId || !messageId || !text || typeof sentAtMs !== "number") continue;
      out.push({ channel, accountId, senderId, messageId, text, sentAtMs });
    }
  }
  return out;
}

/** The standard window: a reply only within 24 hours of the person's last message. The longer ad window is not used. */
export const canReply = (lastInboundAtMs: number | null, nowMs: number): boolean => lastInboundAtMs !== null && nowMs - lastInboundAtMs < 24 * 60 * 60_000;
