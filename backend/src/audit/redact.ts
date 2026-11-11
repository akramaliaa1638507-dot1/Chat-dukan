/**
 * Redaction for audit rows (docs/03 section 5 item 4). `before` and `after` are cut down BEFORE they
 * reach the database, so a secret that slips into a diff by mistake is not stored.
 *
 * Rules, all fail-safe (when unsure, hide):
 *  1. A key whose normalized name contains a sensitive word is replaced by "[redacted]".
 *  2. A string that looks like a token (JWT, long base64 or hex run) is replaced, whatever its key.
 *  3. Long strings, long arrays, deep objects and big results are cut and marked.
 * This is a safety net, not permission to pass secrets in. Callers should pass only the few fields that
 * changed (an allow-list), never a whole row.
 */

export const REDACTED = "[redacted]";
const MAX_DEPTH = 5;
const MAX_KEYS = 40;
const MAX_ITEMS = 40;
const MAX_STRING = 200;
const MAX_JSON_BYTES = 8000;

const SENSITIVE_WORDS = [
  "password",
  "passwd",
  "secret",
  "token",
  "authorization",
  "cookie",
  "apikey",
  "privatekey",
  "credential",
  "ciphertext",
  "wrappedkey",
  "nonce",
  "otp",
  "totp",
  "jwt",
  "bearer",
  "signature",
  "phone",
  "email",
  "messagetext",
  "body",
];
const SENSITIVE_EXACT = new Set(["code", "key", "pin", "cvv", "iban", "text"]);

function normalize(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function isSensitiveKey(key: string): boolean {
  const k = normalize(key);
  return SENSITIVE_EXACT.has(k) || SENSITIVE_WORDS.some((w) => k.includes(w));
}

const JWT_LIKE = /^eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*$/;
const LONG_TOKEN = /[A-Za-z0-9+/_=-]{32,}/;

function cleanString(value: string): string {
  if (JWT_LIKE.test(value) || LONG_TOKEN.test(value)) return REDACTED;
  return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...[cut]` : value;
}

function clean(value: unknown, depth: number): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return cleanString(value);
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value === undefined || typeof value === "function" || typeof value === "symbol") return null;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return REDACTED; // binary data is never audit content
  if (depth >= MAX_DEPTH) return "[too deep]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => clean(v, depth + 1));
    if (value.length > MAX_ITEMS) items.push(`[${value.length - MAX_ITEMS} more cut]`);
    return items;
  }
  const out: Record<string, unknown> = {};
  const keys = Object.keys(value as Record<string, unknown>);
  for (const key of keys.slice(0, MAX_KEYS)) {
    const v = (value as Record<string, unknown>)[key];
    out[key] = isSensitiveKey(key) ? REDACTED : clean(v, depth + 1);
  }
  if (keys.length > MAX_KEYS) out["_cut_keys"] = keys.length - MAX_KEYS;
  return out;
}

/** Returns a JSON-safe, redacted, size-capped copy, or null for null and undefined. */
export function redactForAudit(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  const cleaned = clean(value, 0);
  const bytes = Buffer.byteLength(JSON.stringify(cleaned), "utf8");
  return bytes > MAX_JSON_BYTES ? { _cut: true, _bytes: bytes } : cleaned;
}
