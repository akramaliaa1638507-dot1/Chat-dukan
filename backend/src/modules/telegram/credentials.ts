import type { CredentialStore } from "../../secrets/credentials.js";
import type { WebhookSecretResolver } from "../../webhooks/secrets.js";
import { botIdOfToken, isBotToken } from "./api.js";
import { TELEGRAM_PROVIDER_KEY } from "./provider.js";

/**
 * Phase 166: what a shop's Telegram connection keeps in the encrypted credential store (one JSON text per account): the bot token and the webhook secret
 * (`<bot id>_<48 hex>`, secret.ts), and optionally the PREVIOUS webhook secret for the minutes after a secret was replaced (requests already on their way still carry it).
 * A stored text that is damaged, or whose secrets belong to another bot than the token, is treated as "not connected": nothing is accepted, nothing is sent.
 */
export interface TelegramCredentials {
  botToken: string;
  webhookSecret: string;
  previousWebhookSecret: string | null;
}

const SECRET = /^([0-9]{5,20})_[0-9a-f]{48}$/;

export function serializeTelegramCredentials(c: TelegramCredentials): string {
  return JSON.stringify({
    bot_token: c.botToken,
    webhook_secret: c.webhookSecret,
    ...(c.previousWebhookSecret ? { previous_webhook_secret: c.previousWebhookSecret } : {}),
  });
}

/** Null for anything that is not exactly what `serializeTelegramCredentials` writes, for a bad token or secret, or for a secret of another bot. Never throws, never echoes the input. */
export function parseTelegramCredentials(text: string): TelegramCredentials | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const extra = Object.keys(o).filter(
    (k) => !["bot_token", "webhook_secret", "previous_webhook_secret"].includes(k),
  );
  if (extra.length > 0) return null;
  const token = o["bot_token"];
  const secret = o["webhook_secret"];
  const prev = o["previous_webhook_secret"];
  if (typeof token !== "string" || !isBotToken(token) || typeof secret !== "string") return null;
  const botId = botIdOfToken(token);
  if (botId === null || SECRET.exec(secret)?.[1] !== botId) return null;
  if (prev !== undefined && (typeof prev !== "string" || SECRET.exec(prev)?.[1] !== botId))
    return null;
  return {
    botToken: token,
    webhookSecret: secret,
    previousWebhookSecret: typeof prev === "string" ? prev : null,
  };
}

/** The credentials of one connected Telegram account, or null (never connected, revoked, damaged). Plaintext: server code only. */
export async function loadTelegramCredentials(
  store: Pick<CredentialStore, "get">,
  shopId: string,
  accountId: string,
): Promise<TelegramCredentials | null> {
  const raw = await store.get(shopId, accountId, { type: "system" });
  return raw === null ? null : parseTelegramCredentials(raw);
}

/**
 * The secrets the webhook framework checks Telegram requests with: the current secret of the account and, during a replacement, the previous one. Every other provider is
 * answered by `base`. No credentials (or any failure reading them) means no secret, so the request is refused (fail closed).
 */
export function telegramWebhookSecrets(
  base: WebhookSecretResolver,
  store: Pick<CredentialStore, "get"> | null,
): WebhookSecretResolver {
  return {
    appSecrets: (providerKey) => base.appSecrets(providerKey),
    async accountSecrets(account) {
      if (account.providerKey !== TELEGRAM_PROVIDER_KEY) return base.accountSecrets(account);
      if (store === null) return [];
      try {
        const c = await loadTelegramCredentials(
          store,
          account.shopId,
          account.integrationAccountId,
        );
        if (c === null) return [];
        return [
          Buffer.from(c.webhookSecret, "utf8"),
          ...(c.previousWebhookSecret ? [Buffer.from(c.previousWebhookSecret, "utf8")] : []),
        ];
      } catch {
        return [];
      }
    },
  };
}
