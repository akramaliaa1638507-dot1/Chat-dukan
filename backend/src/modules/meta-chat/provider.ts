import { createHash, timingSafeEqual } from "node:crypto";
import { WebhookParseError } from "../../webhooks/provider.js";
import type { ParsedWebhook, WebhookProvider } from "../../webhooks/provider.js";
import { parseMetaPayload, type MetaChannel } from "./rules.js";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest();

/**
 * Messenger or Instagram as a webhook provider (phase 221, docs/22). Same scheme as WhatsApp: one app secret
 * (WEBHOOK_SECRET_MESSENGER, WEBHOOK_SECRET_INSTAGRAM), `x-hub-signature-256` over the raw body, GET handshake.
 * Never tried against Meta.
 */
export function createMetaProvider(channel: MetaChannel, opts: { verifyToken?: string | undefined }): WebhookProvider {
  const token = opts.verifyToken && opts.verifyToken.length >= 16 ? opts.verifyToken : null;
  const object = channel === "messenger" ? "page" : "instagram";
  return {
    key: channel,
    secretScope: "app",
    scheme: { kind: "hmac", algorithm: "sha256", signatureHeader: "x-hub-signature-256", encoding: "hex", prefix: "sha256=", signed: "body" },
    parse(raw): ParsedWebhook {
      let payload: unknown;
      try {
        payload = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new WebhookParseError("body is not JSON");
      }
      const root = payload as { object?: unknown; entry?: unknown } | null;
      if (root?.object !== object || !Array.isArray(root.entry)) throw new WebhookParseError("body is not an event of this channel");
      const messages = parseMetaPayload(payload);
      const ids = [...new Set((root.entry as ({ id?: unknown } | null)[]).map((e) => e?.id).filter((v): v is string => typeof v === "string"))];
      return {
        eventType: messages.length > 0 ? "messages" : "other",
        dedupeKey: null,
        externalAccountId: ids.length === 1 ? (ids[0] ?? null) : null,
        occurredAt: messages[0] ? new Date(messages[0].sentAtMs) : null,
        payload,
      };
    },
    challenge(query) {
      const given = query["hub.verify_token"];
      const challenge = query["hub.challenge"];
      if (!token || query["hub.mode"] !== "subscribe" || given === undefined || challenge === undefined) return Promise.resolve(null);
      if (!timingSafeEqual(sha(given), sha(token)) || !/^[A-Za-z0-9_-]{1,200}$/.test(challenge)) return Promise.resolve(null);
      return Promise.resolve({ status: 200, body: challenge });
    },
  };
}
