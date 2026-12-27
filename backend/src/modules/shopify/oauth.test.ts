import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authorizeUrl, signState, verifySignedQuery, verifyState } from "./oauth.js";

const SECRET = "test-client-secret-0123456789";
const NOW = 1_800_000_000_000;
const signed = (params: Record<string, string>): string => {
  const message = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  return new URLSearchParams({ ...params, hmac: createHmac("sha256", SECRET).update(message).digest("hex") }).toString();
};
const base = { shop: "demo.myshopify.com", timestamp: String(NOW / 1000) };
const claims = { userId: "u1", shopId: "s1", shopDomain: "demo.myshopify.com" };

describe("signed query", () => {
  it("accepts a correct one", () => {
    expect(verifySignedQuery(signed(base), SECRET, NOW)?.shopDomain).toBe("demo.myshopify.com");
  });
  it("refuses a changed value, a wrong secret, an old time, a foreign host and a repeated key", () => {
    expect(verifySignedQuery(signed(base).replace("demo", "evil"), SECRET, NOW)).toBeNull();
    expect(verifySignedQuery(signed(base), "other-secret", NOW)).toBeNull();
    expect(verifySignedQuery(signed(base), SECRET, NOW + 3_601_000)).toBeNull();
    expect(verifySignedQuery(signed({ ...base, shop: "demo.example.com" }), SECRET, NOW)).toBeNull();
    expect(verifySignedQuery(`${signed(base)}&shop=demo.myshopify.com`, SECRET, NOW)).toBeNull();
  });
});

describe("state", () => {
  it("fits only the same person, shop and store, for ten minutes", () => {
    const state = signState(claims, SECRET, NOW);
    expect(verifyState(state, claims, SECRET, NOW)).toBe(true);
    expect(verifyState(state, { ...claims, userId: "u2" }, SECRET, NOW)).toBe(false);
    expect(verifyState(state, { ...claims, shopId: "s2" }, SECRET, NOW)).toBe(false);
    expect(verifyState(state, claims, SECRET, NOW + 601_000)).toBe(false);
    expect(verifyState(`${state}x.y`, claims, SECRET, NOW)).toBe(false);
  });
  it("builds the address on the store's own host", () => {
    const url = new URL(authorizeUrl({ shopDomain: claims.shopDomain, clientId: "cid", redirectUri: "https://app.example.com/shopify/callback", state: "st" }));
    expect(url.host).toBe(claims.shopDomain);
    expect(url.searchParams.get("scope")).toBe("read_products,read_inventory,write_orders");
  });
});
