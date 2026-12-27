import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { WebhookParseError, type ParsedWebhook, type WebhookProvider } from "../../webhooks/provider.js";
import { isAutomatedMail, normalizeEmail, senderIdentity, shopKeyFromRecipient, type Headers } from "./rules.js";

/**
 * SendGrid Inbound Parse as a webhook provider (phase 207, docs/20). NOT registered yet (208).
 * NOT verified against SendGrid: the field names, the `dkim` format, and Basic auth in the destination URL.
 */

/** Text fields of a multipart/form-data body. Files (attachments) are dropped. A repeated field name is refused. */
export function formFields(raw: Buffer, contentType: string): Map<string, string> {
  const boundary = /^multipart\/form-data;.*boundary="?([^";]{1,200})"?/i.exec(contentType)?.[1];
  if (!boundary) throw new WebhookParseError("not a form body");
  const fields = new Map<string, string>();
  const parts = raw.toString("latin1").split(`--${boundary}`);
  if (parts.length > 60) throw new WebhookParseError("too many parts");
  for (const part of parts.slice(1, -1)) {
    const cut = part.indexOf("\r\n\r\n");
    if (cut < 0) continue;
    const head = part.slice(0, cut);
    const name = /content-disposition:[^\r\n]*?;\s*name="([^"]{1,100})"/i.exec(head)?.[1];
    if (!name || /;\s*filename=/i.test(head)) continue;
    if (fields.has(name)) throw new WebhookParseError("repeated field");
    fields.set(name, Buffer.from(part.slice(cut + 4).replace(/\r\n$/, ""), "latin1").toString("utf8"));
  }
  return fields;
}

/** The single address of a From value. A display name can contain a fake address, so quoted text is removed first. */
export function fromAddress(value: string): string | null {
  const bare = value.replace(/"(?:\\.|[^"\\])*"/g, "");
  const angled = [...bare.matchAll(/<([^<>]*)>/g)];
  if (angled.length > 1) return null;
  return normalizeEmail(angled[0]?.[1] ?? bare);
}

function mailHeaders(block: string): Headers {
  const out: Headers = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim();
  }
  return out;
}

export function readInbound(fields: Map<string, string>, inboundDomain: string) {
  let to: unknown;
  try {
    to = (JSON.parse(fields.get("envelope") ?? "") as { to?: unknown }).to;
  } catch {
    throw new WebhookParseError("no envelope");
  }
  const shopKey = (Array.isArray(to) ? to : []).map((t) => shopKeyFromRecipient(String(t), inboundDomain)).find((k) => k !== null);
  const from = fromAddress(fields.get("from") ?? "");
  const headers = mailHeaders(fields.get("headers") ?? "");
  if (!shopKey || !from || isAutomatedMail(from, headers, inboundDomain)) return null;
  const dkim = [...(fields.get("dkim") ?? "").matchAll(/@([a-z0-9.-]+)\s*:\s*(pass|fail)/gi)].map((m) => ({ domain: m[1]!, pass: m[2]!.toLowerCase() === "pass" }));
  const identity = senderIdentity(from, { dkim });
  const text = (fields.get("text") ?? "").split("\u0000").join("").trim().slice(0, 4000);
  if (!identity || !text) return null; // HTML-only mail is dropped for now (docs/20)
  const messageId = headers["message-id"]?.slice(0, 500);
  return { shopKey, identity, text, subject: (fields.get("subject") ?? "").slice(0, 200), messageId: messageId ?? null };
}

export function createEmailProvider(inboundDomain: string): WebhookProvider {
  return {
    key: "email",
    secretScope: "app",
    scheme: {
      kind: "custom",
      verify({ headers, secrets }: { headers: IncomingHttpHeaders; secrets: readonly Buffer[] }) {
        const b64 = /^Basic ([A-Za-z0-9+/=]{1,500})$/.exec(headers.authorization ?? "")?.[1];
        if (!b64) return "bad_signature";
        const hash = (b: Buffer) => createHash("sha256").update(b).digest();
        const got = hash(Buffer.from(b64, "base64"));
        return secrets.some((s) => timingSafeEqual(hash(s), got)) ? "ok" : "bad_signature";
      },
    },
    maxBodyBytes: 1024 * 1024,
    parse(raw, headers): ParsedWebhook {
      const mail = readInbound(formFields(raw, headers["content-type"] ?? ""), inboundDomain);
      // Message-ID is chosen by the sender, so it only counts together with the shop and the sender.
      const dedupeKey = mail?.messageId ? createHash("sha256").update(JSON.stringify([mail.shopKey, mail.identity, mail.messageId])).digest("hex") : null;
      return { eventType: mail ? "message" : "ignored", dedupeKey, externalAccountId: mail?.shopKey ?? null, occurredAt: null, payload: mail ?? { ignored: true } };
    },
  };
}
