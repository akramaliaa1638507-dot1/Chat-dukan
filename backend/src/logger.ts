import { pino } from "pino";
import type { Logger } from "pino";

/**
 * Paths whose values are replaced by "[Redacted]" in every log line (docs/03 section 5 item 4).
 * Pino matches exact paths, and "*" stands for one level, so the common shapes are listed here.
 * This is a safety net: the rule for code is still "do not log secrets, tokens, contact details or
 * message text". Add a path here when a new log shape appears.
 */
export const LOG_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "headers.authorization",
  "headers.cookie",
  "authorization",
  "password",
  "token",
  "secret",
  "SECRETS_KEYS",
  "SECRETS_ACTIVE_KEY",
  "WEB_CHAT_TOKEN_SECRET",
  "DATABASE_URL",
  "WORKER_DATABASE_URL",
  "*.password",
  "*.token",
  "*.access_token",
  "*.refresh_token",
  "*.secret",
  "*.api_key",
  "*.apiKey",
  "*.ciphertext",
  "*.wrappedKey",
  "*.authorization",
  "*.SECRETS_KEYS",
  "*.WEB_CHAT_TOKEN_SECRET",
  "*.DATABASE_URL",
  "*.WORKER_DATABASE_URL",
];

export function createLogger(level: string): Logger {
  return pino({ level, redact: LOG_REDACT_PATHS });
}
