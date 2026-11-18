import type { IncomingHttpHeaders } from "node:http";

/**
 * What the framework needs to know about ONE provider (WhatsApp, a payment gateway, a courier). An adapter file supplies this object;
 * the steps every provider shares (raw body, signature, replay window, tenant lookup, durable accept, idempotency) are written once in
 * service.ts. No provider is registered in this phase: every fact about a real provider (header names, id fields, retry behaviour) is
 * verified when its adapter is built (brief item 348). Nothing here names a provider.
 */

export const PROVIDER_KEY = /^[a-z][a-z0-9_]{1,31}$/;
/** Hard ceiling for one webhook body. A provider may ask for less, never more. */
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
export const DEFAULT_WEBHOOK_BODY_BYTES = 256 * 1024;

/** The common scheme: HMAC over the raw body (optionally with a signed timestamp). Declarative, so the check is not re-written per provider. */
export interface HmacScheme {
  kind: "hmac";
  /** sha1 is deliberately not offered. */
  algorithm: "sha256" | "sha512";
  /** Header that carries the signature (lower case). A repeated header is refused. */
  signatureHeader: string;
  encoding: "hex" | "base64";
  /** Text before the signature in the header, such as "sha256=". */
  prefix?: string;
  /** What is signed: the body, or `${timestamp}.${body}`. */
  signed: "body" | "timestamp_dot_body";
  /** Replay window. Needed when `signed` is `timestamp_dot_body`. A timestamp that is NOT part of the signed text is refused at registration: it would protect nothing. */
  timestamp?: { header: string; unit: "seconds" | "milliseconds"; toleranceSeconds: number };
}

export type VerifyOutcome = "ok" | "bad_signature" | "stale";

/** For a scheme that is not plain HMAC (for example a signature over a URL and form fields). Must compare in constant time. */
export interface CustomScheme {
  kind: "custom";
  verify(input: {
    raw: Buffer;
    headers: IncomingHttpHeaders;
    secrets: readonly Buffer[];
    nowMs: number;
  }): VerifyOutcome;
}

export type SignatureScheme = HmacScheme | CustomScheme;

/** What a verified body says, in our vocabulary. Everything in it is still untrusted data. */
export interface ParsedWebhook {
  /** Provider's event name, 1 to 100 characters. */
  eventType: string;
  /**
   * The provider's own event id. The inbox is unique per provider across ALL accounts. With secretScope "account" the framework puts the
   * account id in front of it; with secretScope "app" the id must already be unique across every account of the provider.
   * Null means "use a hash of the exact body" (an identical resend is then a duplicate).
   */
  dedupeKey: string | null;
  /** Which provider account this belongs to (phone number id, store id, shop domain), as the provider calls it. */
  externalAccountId: string | null;
  occurredAt: Date | null;
  /** JSON to keep in the inbox. The raw body is not stored. */
  payload: unknown;
}

export class WebhookParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookParseError";
  }
}

export interface ChallengeAnswer {
  status: number;
  /** Plain text body (providers echo a token or a challenge string). */
  body: string;
}

export interface WebhookProvider {
  key: string;
  /**
   * "app": one secret for every shop (a platform app secret). The signature is checked first, then the shop is found.
   * "account": each shop has its own secret. The provider account id is read from the unverified request to find which secret to
   *   try (peekAccount); a wrong or unknown account and a wrong signature are refused with the same answer.
   */
  secretScope: "app" | "account";
  scheme: SignatureScheme;
  /** Smaller than the default when the provider's bodies are small. */
  maxBodyBytes?: number;
  /** Required for secretScope "account": the claimed provider account id, read without trusting it. Return null when absent. */
  peekAccount?(raw: Buffer, headers: IncomingHttpHeaders): string | null;
  /** Called ONLY after the signature is verified. Throw WebhookParseError for a body that cannot be understood. */
  parse(raw: Buffer, headers: IncomingHttpHeaders): ParsedWebhook;
  /** Optional GET verification (a provider asks "is this really your endpoint?"). Return null to answer 404. */
  challenge?(
    query: Record<string, string | undefined>,
    secrets: WebhookSecretLookup,
  ): Promise<ChallengeAnswer | null>;
}

/** The part of the secret store a challenge may use. */
export interface WebhookSecretLookup {
  appSecrets(providerKey: string): Promise<Buffer[]>;
}
