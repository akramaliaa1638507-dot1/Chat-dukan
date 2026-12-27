import type { CredentialStore } from "../../secrets/credentials.js";
import { ShopifyError } from "./client.js";
import type { ShopifyClient } from "./client.js";
import { parseShopifyTokens, serializeShopifyTokens } from "./credentials.js";

const MARGIN_MS = 5 * 60_000;

/**
 * A usable access token for a job. It lasts one hour; it is renewed with the refresh token and BOTH new tokens are stored.
 * Null: the merchant has to connect again.
 */
export async function accessToken(
  deps: { client: ShopifyClient; credentials: Pick<CredentialStore, "get" | "put">; app: { clientId: string; clientSecret: string }; now?: () => number },
  shopId: string,
  accountId: string,
  shopDomain: string,
): Promise<string | null> {
  const now = (deps.now ?? Date.now)();
  const raw = await deps.credentials.get(shopId, accountId, { type: "system" });
  const tokens = raw === null ? null : parseShopifyTokens(raw);
  if (!tokens) return null;
  if (tokens.accessExpiresAt.getTime() - MARGIN_MS > now) return tokens.accessToken;
  if (tokens.refreshExpiresAt.getTime() <= now) return null;
  try {
    const next = await deps.client.refresh({ shopDomain, ...deps.app, refreshToken: tokens.refreshToken });
    await deps.credentials.put(shopId, accountId, serializeShopifyTokens(next), { type: "system" });
    return next.accessToken;
  } catch (err) {
    if (err instanceof ShopifyError && err.kind === "rejected") return null;
    throw err;
  }
}
