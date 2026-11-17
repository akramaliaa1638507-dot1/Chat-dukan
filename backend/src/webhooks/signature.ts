import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { HmacScheme, SignatureScheme } from "./provider.js";

export type VerifyResult =
  | { ok: true }
  | {
      ok: false;
      reason: "no_secret" | "missing_signature" | "bad_signature" | "missing_timestamp" | "stale";
    };

/** One header value, or null when it is missing, empty or repeated (a repeated header is ambiguous, so it is refused). */
function single(headers: IncomingHttpHeaders, name: string): string | null {
  const v = headers[name];
  if (typeof v !== "string" || v.length === 0 || v.length > 2048) return null;
  return v;
}

function decode(text: string, encoding: "hex" | "base64"): Buffer | null {
  if (encoding === "hex") return /^(?:[0-9a-f]{2})+$/i.test(text) ? Buffer.from(text, "hex") : null;
  return /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text) &&
    text.length > 0
    ? Buffer.from(text, "base64")
    : null;
}

/** Whole seconds since the epoch, read strictly: digits only, no sign, no fraction, no spaces. */
function readTimestampMs(text: string, unit: "seconds" | "milliseconds"): number | null {
  if (!/^\d{1,16}$/.test(text)) return null;
  const n = Number(text);
  return unit === "seconds" ? n * 1000 : n;
}

function verifyHmac(
  scheme: HmacScheme,
  secrets: readonly Buffer[],
  raw: Buffer,
  headers: IncomingHttpHeaders,
  nowMs: number,
): VerifyResult {
  if (secrets.length === 0) return { ok: false, reason: "no_secret" };

  const sigHeader = single(headers, scheme.signatureHeader);
  if (sigHeader === null) return { ok: false, reason: "missing_signature" };
  const prefix = scheme.prefix ?? "";
  if (!sigHeader.startsWith(prefix)) return { ok: false, reason: "bad_signature" };
  const given = decode(sigHeader.slice(prefix.length), scheme.encoding);
  if (given === null) return { ok: false, reason: "bad_signature" };

  let stamp: string | null = null;
  if (scheme.timestamp) {
    stamp = single(headers, scheme.timestamp.header);
    if (stamp === null && scheme.signed === "timestamp_dot_body")
      return { ok: false, reason: "missing_timestamp" };
  }
  const message =
    scheme.signed === "timestamp_dot_body"
      ? Buffer.concat([Buffer.from(`${stamp ?? ""}.`, "utf8"), raw])
      : raw;

  // Every secret is tried, with no early exit, so the time taken does not say which one (or whether one) matched.
  let match = false;
  for (const secret of secrets) {
    const expected = createHmac(scheme.algorithm, secret).update(message).digest();
    if (expected.length === given.length && timingSafeEqual(expected, given)) match = true;
  }
  if (!match) return { ok: false, reason: "bad_signature" };

  // Only a signature that is valid can say "stale": an attacker without the secret learns nothing from the timestamp.
  if (scheme.timestamp) {
    if (stamp === null) return { ok: false, reason: "missing_timestamp" };
    const at = readTimestampMs(stamp, scheme.timestamp.unit);
    if (at === null) return { ok: false, reason: "missing_timestamp" };
    if (Math.abs(nowMs - at) > scheme.timestamp.toleranceSeconds * 1000)
      return { ok: false, reason: "stale" };
  }
  return { ok: true };
}

/** Checks the signature of a RAW body. Never throws for bad input: a refusal is a value. */
export function verifyWebhook(
  scheme: SignatureScheme,
  secrets: readonly Buffer[],
  raw: Buffer,
  headers: IncomingHttpHeaders,
  nowMs: number,
): VerifyResult {
  if (scheme.kind === "hmac") return verifyHmac(scheme, secrets, raw, headers, nowMs);
  if (secrets.length === 0) return { ok: false, reason: "no_secret" };
  try {
    const out = scheme.verify({ raw, headers, secrets, nowMs });
    return out === "ok" ? { ok: true } : { ok: false, reason: out };
  } catch {
    return { ok: false, reason: "bad_signature" };
  }
}

/** For tests and for adapters' own tests: the header value a provider would send. */
export function signForTest(
  scheme: HmacScheme,
  secret: Buffer | string,
  raw: Buffer | string,
  timestamp?: string,
): string {
  const body = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, "utf8");
  const message =
    scheme.signed === "timestamp_dot_body"
      ? Buffer.concat([Buffer.from(`${timestamp ?? ""}.`, "utf8"), body])
      : body;
  const digest = createHmac(scheme.algorithm, secret).update(message).digest();
  return `${scheme.prefix ?? ""}${digest.toString(scheme.encoding)}`;
}
