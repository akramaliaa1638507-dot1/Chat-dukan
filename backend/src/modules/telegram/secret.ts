import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { VerifyOutcome } from "../../webhooks/provider.js";

/**
 * Phase 165: the webhook secret of one Telegram bot (docs/14). Facts (official Bot API, method setWebhook): the `secret_token` is 1 to 256 characters of
 * A-Z, a-z, 0-9, `_` and `-`; Telegram sends it verbatim in the header `X-Telegram-Bot-Api-Secret-Token` on every request; there is NO signature over the body.
 * Every shop connects its OWN bot, so every shop has its own secret. The framework must find the right secret BEFORE it can check anything, and the body of an
 * update names no bot. So the secret carries the bot id in front: `<bot id>_<48 hex characters>`. The part before the first `_` is only a LOCATOR (it picks which stored
 * secret to compare); the check is the exact, constant-time comparison of the WHOLE header with the stored secret. A guessed locator proves nothing.
 */
export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";
const SECRET_SHAPE = /^([0-9]{5,20})_([0-9a-f]{48})$/;

/** A new secret for the bot with this id (the number before the colon in the bot token). 48 hex characters are 192 bits of randomness. */
export function generateWebhookSecret(
  botId: string,
  random: (n: number) => Buffer = randomBytes,
): string {
  if (!/^[0-9]{5,20}$/.test(botId)) throw new Error("bot id must be 5 to 20 digits");
  return `${botId}_${random(24).toString("hex")}`;
}

function header(headers: IncomingHttpHeaders): string | null {
  const v = headers[TELEGRAM_SECRET_HEADER];
  return typeof v === "string" && v.length > 0 && v.length <= 300 ? v : null;
}

/** The bot id claimed by the header, read WITHOUT trusting it (used only to find the stored secret). Null when the header is missing or not shaped like ours. */
export function peekBotId(headers: IncomingHttpHeaders): string | null {
  const h = header(headers);
  const m = h === null ? null : SECRET_SHAPE.exec(h);
  return m?.[1] ?? null;
}

/** Exact comparison of the header with every stored secret (a secret can be replaced while old requests are still in flight, so more than one may be valid). No early exit. */
export function verifyTelegramSecret(
  headers: IncomingHttpHeaders,
  secrets: readonly Buffer[],
): VerifyOutcome {
  const h = header(headers);
  if (h === null) return "bad_signature";
  const given = Buffer.from(h, "utf8");
  let match = false;
  for (const s of secrets) {
    if (s.length === given.length && timingSafeEqual(s, given)) match = true;
  }
  return match ? "ok" : "bad_signature";
}

/** True when the text is a valid `secret_token` for setWebhook. */
export function isValidSecretToken(secret: string): boolean {
  return /^[A-Za-z0-9_-]{1,256}$/.test(secret);
}
