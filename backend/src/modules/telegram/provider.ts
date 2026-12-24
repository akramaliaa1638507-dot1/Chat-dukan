import { WebhookParseError } from "../../webhooks/provider.js";
import type { ParsedWebhook, WebhookProvider } from "../../webhooks/provider.js";
import { extractTelegram } from "./payload.js";
import { peekBotId, verifyTelegramSecret } from "./secret.js";

export const TELEGRAM_PROVIDER_KEY = "telegram";

/**
 * Telegram Bot API as a provider of the webhook framework (webhooks/provider.ts), docs/14. Facts (official Bot API, setWebhook): the check is a shared secret sent
 * verbatim in `X-Telegram-Bot-Api-Secret-Token`, not a signature. Every shop connects its OWN bot, so `secretScope` is "account": the bot id in front of the secret finds the
 * stored secret (secret.ts), and the whole header must equal it. There is no timestamp, so a replay is made harmless by the inbox (the dedupe key is the `update_id`, unique per bot)
 * and by the message id check of the inbound door. Telegram retries a request that did not get a 2xx; the framework answers 2xx once the event is stored.
 * Not registered in the provider registry yet (phase 167 adds the route, the feature flag and the registration). Phase 166 added the secret lookup (credentials.ts) and the inbound handler (handler.ts).
 */
export function createTelegramProvider(): WebhookProvider {
  return {
    key: TELEGRAM_PROVIDER_KEY,
    secretScope: "account",
    scheme: {
      kind: "custom",
      verify: ({ headers, secrets }) => verifyTelegramSecret(headers, secrets),
    },
    // Telegram updates are small; text is at most 4096 characters.
    maxBodyBytes: 64 * 1024,
    peekAccount: (_raw, headers) => peekBotId(headers),
    parse(raw, headers): ParsedWebhook {
      let payload: unknown;
      try {
        payload = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new WebhookParseError("body is not JSON");
      }
      const x = extractTelegram(payload);
      if (x.kind === "ignored" && x.updateId === null)
        throw new WebhookParseError("body is not a Telegram update");
      const account = peekBotId(headers);
      return {
        eventType: x.kind === "message" ? "message" : "ignored",
        // The update id is unique per bot; with secretScope "account" the framework puts the account id in front of it.
        dedupeKey: x.updateId,
        externalAccountId: account,
        occurredAt: x.kind === "message" ? x.message.sentAt : null,
        // Only a message is kept; the inbox does not store what the shop will never see.
        payload:
          x.kind === "message"
            ? { update_id: x.updateId, bot_id: account, message: x.message }
            : { update_id: x.updateId, ignored: x.reason },
      };
    },
  };
}
