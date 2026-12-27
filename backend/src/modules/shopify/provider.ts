import type { IncomingHttpHeaders } from "node:http";
import { MAX_WEBHOOK_BODY_BYTES, WebhookParseError } from "../../webhooks/provider.js";
import type { ParsedWebhook, WebhookProvider } from "../../webhooks/provider.js";
import { SHOPIFY_SIGNATURE, normalizeShopDomain } from "./rules.js";

export const SHOPIFY_PROVIDER_KEY = "shopify";

/** Only product events keep their body. The others carry personal data (the owner's or a customer's) that we do not need. */
const KEEPS_BODY = new Set(["products/create", "products/update"]);

function header(headers: IncomingHttpHeaders, name: string): string | null {
  const v = headers[name];
  return typeof v === "string" && v.length > 0 && v.length <= 200 ? v : null;
}

/**
 * Shopify as a provider of the webhook framework. One app secret for every store. The headers are not signed: the body is,
 * so where a body names its store (the privacy topics) it must match the header.
 */
export function createShopifyProvider(): WebhookProvider {
  return {
    key: SHOPIFY_PROVIDER_KEY,
    secretScope: "app",
    scheme: SHOPIFY_SIGNATURE,
    maxBodyBytes: MAX_WEBHOOK_BODY_BYTES,
    parse(raw, headers): ParsedWebhook {
      const topic = header(headers, "x-shopify-topic");
      const domain = normalizeShopDomain(header(headers, "x-shopify-shop-domain") ?? "");
      if (!topic || topic.length > 100 || !domain) throw new WebhookParseError("missing Shopify headers");
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new WebhookParseError("body is not JSON");
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) throw new WebhookParseError("body is not an object");
      const b = body as Record<string, unknown>;
      if (typeof b["shop_domain"] === "string" && normalizeShopDomain(b["shop_domain"]) !== domain) throw new WebhookParseError("store mismatch");
      const at = new Date(header(headers, "x-shopify-triggered-at") ?? "");
      const occurredAt = Number.isNaN(at.getTime()) ? null : at;
      const id = header(headers, "x-shopify-webhook-id");
      const product = KEEPS_BODY.has(topic) ? body : topic === "products/delete" ? { id: b["id"] } : null;
      return {
        eventType: topic,
        dedupeKey: id && id.length <= 90 ? `${domain}:${id}` : null,
        externalAccountId: domain,
        occurredAt,
        payload: { shop_domain: domain, triggered_at: occurredAt?.toISOString() ?? null, ...(product ? { product } : {}) },
      };
    },
  };
}
