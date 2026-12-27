import type { WebhookSecretResolver } from "../../webhooks/secrets.js";
import type { ShopifyTokens } from "./client.js";
import { SHOPIFY_PROVIDER_KEY } from "./provider.js";

/** What the encrypted credential store keeps for one connected store. Phase 186 reads it and renews the access token. */
export function serializeShopifyTokens(t: ShopifyTokens): string {
  return JSON.stringify({
    access_token: t.accessToken,
    refresh_token: t.refreshToken,
    access_expires_at: t.accessExpiresAt.toISOString(),
    refresh_expires_at: t.refreshExpiresAt.toISOString(),
  });
}

/** Null for anything that is not what serializeShopifyTokens writes. Never echoes the input. */
export function parseShopifyTokens(text: string): Omit<ShopifyTokens, "scopes"> | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const { access_token, refresh_token, access_expires_at, refresh_expires_at } = v as Record<string, unknown>;
  if (typeof access_token !== "string" || typeof refresh_token !== "string" || typeof access_expires_at !== "string" || typeof refresh_expires_at !== "string") return null;
  const accessExpiresAt = new Date(access_expires_at);
  const refreshExpiresAt = new Date(refresh_expires_at);
  if (Number.isNaN(accessExpiresAt.getTime()) || Number.isNaN(refreshExpiresAt.getTime())) return null;
  return { accessToken: access_token, refreshToken: refresh_token, accessExpiresAt, refreshExpiresAt };
}

/** Shopify signs every store's events with the one client secret of our app. No secret configured: every event is refused. */
export function shopifyWebhookSecrets(base: WebhookSecretResolver, clientSecret: string | null): WebhookSecretResolver {
  return {
    appSecrets: (providerKey) => (providerKey === SHOPIFY_PROVIDER_KEY ? Promise.resolve(clientSecret ? [Buffer.from(clientSecret, "utf8")] : []) : base.appSecrets(providerKey)),
    accountSecrets: (account) => base.accountSecrets(account),
  };
}
