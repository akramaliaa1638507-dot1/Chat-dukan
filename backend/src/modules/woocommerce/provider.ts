import type { IncomingHttpHeaders } from "node:http";
import { WebhookParseError } from "../../webhooks/provider.js";
import type { WebhookProvider } from "../../webhooks/provider.js";
import type { WebhookSecretResolver } from "../../webhooks/secrets.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import { WOOCOMMERCE_SIGNATURE, normalizeStoreUrl } from "./rules.js";

export const WOOCOMMERCE_PROVIDER_KEY = "woocommerce";
export const WOOCOMMERCE_TOPICS = ["product.created", "product.updated", "product.deleted", "product.restored"] as const;

/** The unsigned test call WooCommerce makes when a webhook is saved; only this exact body is answered without a signature. */
export const isWooPing = (raw: Buffer): boolean => raw.length <= 40 && /^webhook_id=\d{1,20}$/.test(raw.toString("latin1"));

const header = (headers: IncomingHttpHeaders, name: string): string | null => {
  const v = headers[name];
  return typeof v === "string" && v.length > 0 && v.length <= 200 ? v : null;
};
const sourceStore = (headers: IncomingHttpHeaders): string | null => normalizeStoreUrl(header(headers, "x-wc-webhook-source") ?? "");

/** One secret per store. Only the product id is kept: the worker reads the product from the store itself. */
export function createWooCommerceProvider(): WebhookProvider {
  return {
    key: WOOCOMMERCE_PROVIDER_KEY,
    secretScope: "account",
    scheme: WOOCOMMERCE_SIGNATURE,
    maxBodyBytes: 1024 * 1024,
    peekAccount: (_raw, headers) => sourceStore(headers),
    parse(raw, headers) {
      const topic = header(headers, "x-wc-webhook-topic");
      const store = sourceStore(headers);
      if (!topic || topic.length > 100 || !store) throw new WebhookParseError("missing WooCommerce headers");
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new WebhookParseError("body is not JSON");
      }
      const id = typeof body === "object" && body !== null ? (body as { id?: unknown }).id : null;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) throw new WebhookParseError("no product id");
      return {
        eventType: topic,
        dedupeKey: header(headers, "x-wc-webhook-delivery-id")?.slice(0, 100) ?? null,
        externalAccountId: store,
        occurredAt: null,
        payload: { store_url: store, product_id: id },
      };
    },
  };
}

/** The secret of one store, from its stored credentials. Any failure means no secret, so the event is refused. */
export function woocommerceWebhookSecrets(base: WebhookSecretResolver, store: Pick<CredentialStore, "get"> | null): WebhookSecretResolver {
  return {
    appSecrets: (providerKey) => base.appSecrets(providerKey),
    async accountSecrets(account) {
      if (account.providerKey !== WOOCOMMERCE_PROVIDER_KEY) return base.accountSecrets(account);
      try {
        const raw = store ? await store.get(account.shopId, account.integrationAccountId, { type: "system" }) : null;
        const secret = raw === null ? null : (JSON.parse(raw) as { webhook_secret?: unknown }).webhook_secret;
        return typeof secret === "string" && secret.length >= 32 ? [Buffer.from(secret, "utf8")] : [];
      } catch {
        return [];
      }
    },
  };
}
