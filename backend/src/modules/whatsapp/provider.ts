import { createHash, timingSafeEqual } from "node:crypto";
import { WebhookParseError } from "../../webhooks/provider.js";
import type { ParsedWebhook, WebhookProvider } from "../../webhooks/provider.js";
import { extractWhatsApp } from "./payload.js";

export const WHATSAPP_PROVIDER_KEY = "whatsapp";

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** A challenge answer is echoed back, so only a short plain token is accepted (Meta sends a number). */
const CHALLENGE = /^[A-Za-z0-9_-]{1,200}$/;

/**
 * WhatsApp Cloud API as a provider of the webhook framework (webhooks/provider.ts). Facts used (public guides, check against Meta's
 * documentation before launch, brief item 203):
 *  - ONE app secret for every shop (ChatDukan is the Meta app): secretScope "app"; the secret is read from the environment variable
 *    WEBHOOK_SECRET_WHATSAPP (webhooks/secrets.ts). No secret set: every event is refused;
 *  - signature: header `x-hub-signature-256`, "sha256=" then the HMAC-SHA256 of the raw body in hex. There is no signed timestamp, so
 *    replays are made harmless by the inbox (an identical body is a duplicate) and by the message id check of the inbound door;
 *  - GET handshake: `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`; the answer is the challenge as plain text;
 *  - the shop is found from `metadata.phone_number_id` (the connected number), not from the display number.
 * One POST can hold several messages. The inbox event is one POST: its dedupe key is the hash of the body (a resend is identical).
 * A body that names more than one number is stored unresolved (never guessed): brief item 204.
 */
export function createWhatsAppProvider(opts: {
  verifyToken?: string | undefined;
}): WebhookProvider {
  const token = opts.verifyToken && opts.verifyToken.length >= 16 ? opts.verifyToken : null;
  return {
    key: WHATSAPP_PROVIDER_KEY,
    secretScope: "app",
    scheme: {
      kind: "hmac",
      algorithm: "sha256",
      signatureHeader: "x-hub-signature-256",
      encoding: "hex",
      prefix: "sha256=",
      signed: "body",
    },

    parse(raw): ParsedWebhook {
      let payload: unknown;
      try {
        payload = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new WebhookParseError("body is not JSON");
      }
      const x = extractWhatsApp(payload);
      if (
        x.phoneNumberIds.length === 0 &&
        !x.hasMessages &&
        !x.hasStatuses &&
        x.firstField === null
      ) {
        throw new WebhookParseError("body is not a WhatsApp event");
      }
      const eventType = x.hasMessages
        ? "messages"
        : x.hasStatuses
          ? "statuses"
          : (x.firstField ?? "unknown").slice(0, 100);
      const first = x.messages.find((m) => m.sentAt !== null)?.sentAt ?? null;
      return {
        eventType,
        dedupeKey: null,
        externalAccountId: x.phoneNumberIds.length === 1 ? (x.phoneNumberIds[0] ?? null) : null,
        occurredAt: first,
        payload,
      };
    },

    challenge(query) {
      if (!token) return Promise.resolve(null);
      const given = query["hub.verify_token"];
      const challenge = query["hub.challenge"];
      if (query["hub.mode"] !== "subscribe" || given === undefined || challenge === undefined)
        return Promise.resolve(null);
      if (!timingSafeEqual(sha(given), sha(token)) || !CHALLENGE.test(challenge))
        return Promise.resolve(null);
      return Promise.resolve({ status: 200, body: challenge });
    },
  };
}
