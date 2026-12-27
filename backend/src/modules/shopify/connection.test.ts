import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createShopifyConnectionService } from "./connection.js";
import { signState } from "./oauth.js";

const SECRET = "test-client-secret-0123456789";
const NOW = 1_800_000_000_000;
const q = { query: async () => ({ rows: [] }) };
const run = (_a: unknown, _b: unknown, fn?: (x: typeof q) => unknown) => (fn ?? (_b as (x: typeof q) => unknown))(q);

function signedCallback(shopId: string): string {
  const params: Record<string, string> = { code: "abc", shop: "demo.myshopify.com", timestamp: String(NOW / 1000), state: signState({ userId: "u1", shopId, shopDomain: "demo.myshopify.com" }, SECRET, NOW) };
  const message = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  return new URLSearchParams({ ...params, hmac: createHmac("sha256", SECRET).update(message).digest("hex") }).toString();
}

function setup(owner: string | null) {
  const calls: string[] = [];
  const service = createShopifyConnectionService({
    tx: { inShopTx: run, inJobTx: run } as never,
    repo: { listOrders: async () => [], list: async () => [], upsert: async () => "a1", connect: async () => void calls.push("connect"), revoke: async () => undefined },
    accounts: { resolveAccount: async () => (owner ? [{ shop_id: owner, integration_account_id: "x" }] : []) },
    client: {
      refresh: async () => Promise.reject(new Error("unused")),
      productPage: async () => Promise.reject(new Error("unused")),
      cancelOrder: async () => Promise.reject(new Error("unused")),
      createOrder: async () => Promise.reject(new Error("unused")),
      findOrderByTag: async () => Promise.reject(new Error("unused")),
      exchangeCode: async () => {
        calls.push("exchange");
        return { accessToken: "a", refreshToken: "r", accessExpiresAt: new Date(NOW), refreshExpiresAt: new Date(NOW), scopes: ["read_products"] };
      },
    },
    credentials: { put: async () => true, get: async () => null, revoke: async () => true },
    app: { clientId: "cid", clientSecret: SECRET },
    outbox: { enqueue: async () => ({ id: "e", inserted: true }) },
    webOrigin: "https://app.example.com",
    now: () => NOW,
  });
  return { service, calls };
}

describe("shopify connect", () => {
  it("never uses the code of a store that another shop has", async () => {
    const { service, calls } = setup("other");
    await expect(service.complete("u1", { id: "s1" }, signedCallback("s1"))).rejects.toMatchObject({ code: "shopify_store_taken" });
    expect(calls).toEqual([]);
  });
  it("refuses a state made for another shop", async () => {
    const { service, calls } = setup(null);
    await expect(service.complete("u1", { id: "s1" }, signedCallback("s2"))).rejects.toMatchObject({ code: "shopify_request_invalid" });
    expect(calls).toEqual([]);
  });
  it("refuses a grant without every permission", async () => {
    const { service, calls } = setup(null);
    await expect(service.complete("u1", { id: "s1" }, signedCallback("s1"))).rejects.toMatchObject({ code: "shopify_scopes_missing" });
    expect(calls).toEqual(["exchange"]);
  });
});
