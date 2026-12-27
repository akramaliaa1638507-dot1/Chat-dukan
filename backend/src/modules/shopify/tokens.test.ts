import { describe, expect, it } from "vitest";
import { serializeShopifyTokens } from "./credentials.js";
import { accessToken } from "./tokens.js";

const NOW = 1_800_000_000_000;
const stored = (accessMs: number) => serializeShopifyTokens({ accessToken: "old", refreshToken: "r1", accessExpiresAt: new Date(NOW + accessMs), refreshExpiresAt: new Date(NOW + 86_400_000), scopes: [] });

function deps(raw: string) {
  const saved: string[] = [];
  return {
    saved,
    value: {
      app: { clientId: "c", clientSecret: "s" },
      now: () => NOW,
      credentials: { get: async () => raw, put: async (_s: string, _a: string, secret: string) => (saved.push(secret), false) },
      client: {
        refresh: async () => ({ accessToken: "new", refreshToken: "r2", accessExpiresAt: new Date(NOW + 3_600_000), refreshExpiresAt: new Date(NOW + 86_400_000), scopes: [] }),
        exchangeCode: async () => Promise.reject(new Error("unused")),
        productPage: async () => Promise.reject(new Error("unused")),
        cancelOrder: async () => Promise.reject(new Error("unused")),
        createOrder: async () => Promise.reject(new Error("unused")),
        findOrderByTag: async () => Promise.reject(new Error("unused")),
      },
    },
  };
}

describe("shopify access token", () => {
  it("uses a token that is still good", async () => {
    const d = deps(stored(3_600_000));
    expect(await accessToken(d.value, "s1", "a1", "demo.myshopify.com")).toBe("old");
    expect(d.saved).toEqual([]);
  });
  it("renews one that is about to end and stores both new tokens", async () => {
    const d = deps(stored(60_000));
    expect(await accessToken(d.value, "s1", "a1", "demo.myshopify.com")).toBe("new");
    expect(d.saved[0]).toContain("r2");
  });
});
