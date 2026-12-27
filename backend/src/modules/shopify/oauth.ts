import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeShopDomain } from "./rules.js";

/**
 * Shopify authorization code grant, the pure part (phase 185, docs/17). Facts checked on 2026-12-26 on shopify.dev.
 * The merchant never types a store address: the flow starts from the signed query Shopify puts on our page.
 */
export const SHOPIFY_SCOPES = ["read_products", "read_inventory", "write_orders"] as const;
const LAUNCH_MAX_AGE_SECONDS = 3600;
const STATE_TTL_SECONDS = 600;

const hmac = (secret: string, text: string): Buffer => createHmac("sha256", secret).update(text).digest();

function same(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface SignedQuery {
  shopDomain: string;
  params: ReadonlyMap<string, string>;
}

/** Null unless the signature is right, the time is recent and the store is a `*.myshopify.com` host. A repeated key is refused. */
export function verifySignedQuery(query: string, secret: string, nowMs: number): SignedQuery | null {
  const params = new Map<string, string>();
  for (const [key, value] of new URLSearchParams(query.replace(/^\?/, ""))) {
    if (params.has(key)) return null;
    params.set(key, value);
  }
  const given = params.get("hmac");
  if (!given || !/^[0-9a-f]{64}$/.test(given)) return null;
  const message = [...params.keys()]
    .filter((k) => k !== "hmac")
    .sort()
    .map((k) => `${k}=${params.get(k)}`)
    .join("&");
  if (!same(hmac(secret, message), Buffer.from(given, "hex"))) return null;
  const time = params.get("timestamp");
  if (!time || !/^\d{1,12}$/.test(time) || Math.abs(nowMs / 1000 - Number(time)) > LAUNCH_MAX_AGE_SECONDS) return null;
  const shopDomain = normalizeShopDomain(params.get("shop") ?? "");
  return shopDomain ? { shopDomain, params } : null;
}

export interface StateClaims {
  userId: string;
  shopId: string;
  shopDomain: string;
}

/** `state` is signed, not stored: it binds the round trip to one person, one ChatDukan shop and one store, for ten minutes. */
export function signState(claims: StateClaims, secret: string, nowMs: number): string {
  const body = Buffer.from(JSON.stringify([claims.userId, claims.shopId, claims.shopDomain, Math.floor(nowMs / 1000) + STATE_TTL_SECONDS])).toString("base64url");
  return `${body}.${hmac(secret, `shopify-state.${body}`).toString("base64url")}`;
}

export function verifyState(state: string, expected: StateClaims, secret: string, nowMs: number): boolean {
  const [body, signature, extra] = state.split(".");
  if (!body || !signature || extra !== undefined) return false;
  if (!same(hmac(secret, `shopify-state.${body}`), Buffer.from(signature, "base64url"))) return false;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return false;
  }
  if (!Array.isArray(claims)) return false;
  const [userId, shopId, shopDomain, expires] = claims as unknown[];
  return userId === expected.userId && shopId === expected.shopId && shopDomain === expected.shopDomain && typeof expires === "number" && expires * 1000 > nowMs;
}

export function authorizeUrl(input: { shopDomain: string; clientId: string; redirectUri: string; state: string }): string {
  const q = new URLSearchParams({ client_id: input.clientId, scope: SHOPIFY_SCOPES.join(","), redirect_uri: input.redirectUri, state: input.state });
  return `https://${input.shopDomain}/admin/oauth/authorize?${q.toString()}`;
}
