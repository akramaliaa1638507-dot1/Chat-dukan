import { DEFAULT_WEBHOOK_BODY_BYTES, MAX_WEBHOOK_BODY_BYTES, PROVIDER_KEY } from "./provider.js";
import type { WebhookProvider } from "./provider.js";

export class WebhookRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookRegistryError";
  }
}

const HEADER = /^[a-z0-9-]{1,64}$/;

/**
 * The providers this server accepts events from. Registering checks the contract once, at start, so a badly described provider
 * fails loudly then and not in front of a customer. EMPTY in this phase: the first adapter (a channel, a gateway or a courier)
 * registers itself here in its own phase.
 */
export class WebhookRegistry {
  private readonly providers = new Map<string, WebhookProvider>();

  register(p: WebhookProvider): this {
    const problems: string[] = [];
    if (!PROVIDER_KEY.test(p.key))
      problems.push(
        "key must be lower case letters, digits and _, 2 to 32 characters, starting with a letter",
      );
    if (this.providers.has(p.key)) problems.push("registered twice");
    if (p.secretScope !== "app" && p.secretScope !== "account")
      problems.push('secretScope must be "app" or "account"');
    if (p.secretScope === "account" && typeof p.peekAccount !== "function")
      problems.push('secretScope "account" needs peekAccount()');
    if (typeof p.parse !== "function") problems.push("parse() is missing");
    if (
      p.maxBodyBytes !== undefined &&
      !(
        Number.isInteger(p.maxBodyBytes) &&
        p.maxBodyBytes >= 1 &&
        p.maxBodyBytes <= MAX_WEBHOOK_BODY_BYTES
      )
    ) {
      problems.push(`maxBodyBytes must be a whole number from 1 to ${MAX_WEBHOOK_BODY_BYTES}`);
    }
    const s = p.scheme;
    if (s.kind === "hmac") {
      if (s.algorithm !== "sha256" && s.algorithm !== "sha512")
        problems.push("algorithm must be sha256 or sha512");
      if (!HEADER.test(s.signatureHeader) || s.signatureHeader !== s.signatureHeader.toLowerCase())
        problems.push("signatureHeader must be a lower case header name");
      if (s.encoding !== "hex" && s.encoding !== "base64")
        problems.push("encoding must be hex or base64");
      if (s.signed === "timestamp_dot_body" && !s.timestamp)
        problems.push("signing the timestamp needs a timestamp header and a tolerance");
      if (s.signed !== "body" && s.signed !== "timestamp_dot_body")
        problems.push('signed must be "body" or "timestamp_dot_body"');
      if (s.timestamp && s.signed === "body")
        problems.push(
          "a timestamp that is not part of the signed text protects nothing: sign it (timestamp_dot_body) or leave it out",
        );
      if (s.timestamp) {
        if (!HEADER.test(s.timestamp.header))
          problems.push("timestamp header must be a lower case header name");
        if (!(s.timestamp.toleranceSeconds >= 30 && s.timestamp.toleranceSeconds <= 3600))
          problems.push("timestamp tolerance must be 30 to 3600 seconds");
        if (s.timestamp.unit !== "seconds" && s.timestamp.unit !== "milliseconds")
          problems.push("timestamp unit must be seconds or milliseconds");
      }
    } else if (s.kind === "custom") {
      if (typeof s.verify !== "function") problems.push("a custom scheme needs verify()");
    } else {
      problems.push("scheme.kind must be hmac or custom");
    }
    if (problems.length > 0)
      throw new WebhookRegistryError(`webhook provider "${p.key}": ${problems.join("; ")}`);
    this.providers.set(p.key, p);
    return this;
  }

  get(key: string): WebhookProvider | undefined {
    return this.providers.get(key);
  }

  keys(): string[] {
    return [...this.providers.keys()].sort();
  }

  bodyLimit(p: WebhookProvider): number {
    return Math.min(p.maxBodyBytes ?? DEFAULT_WEBHOOK_BODY_BYTES, MAX_WEBHOOK_BODY_BYTES);
  }
}

/** The real registry. No provider yet (see the class comment). */
export const webhookProviders = new WebhookRegistry();
