import { describe, expect, it } from "vitest";
import { createShopifyClient, readProductPage, readTokens } from "./client.js";

const good = { access_token: "a", refresh_token: "r", expires_in: 3600, refresh_token_expires_in: 7776000, scope: "read_products,read_inventory" };

describe("shopify token answer", () => {
  it("needs an expiring token with a refresh token", () => {
    expect(readTokens(good, 0)?.accessExpiresAt.getTime()).toBe(3_600_000);
    expect(readTokens({ ...good, refresh_token: undefined }, 0)).toBeNull();
    expect(readTokens({ ...good, expires_in: undefined }, 0)).toBeNull();
  });
  it("never calls a host that is not a Shopify store", async () => {
    let calls = 0;
    const client = createShopifyClient((async () => {
      calls += 1;
      return new Response("{}");
    }) as typeof fetch);
    await expect(client.exchangeCode({ shopDomain: "evil.example.com", clientId: "c", clientSecret: "s", code: "x" })).rejects.toThrow();
    expect(calls).toBe(0);
  });
});

describe("shopify product page", () => {
  const page = (hasNextPage: boolean) => ({
    data: {
      shop: { currencyCode: "PKR" },
      products: {
        pageInfo: { hasNextPage },
        nodes: [{ id: "gid://shopify/Product/42", title: "Shirt", status: "ACTIVE", updatedAt: "2026-12-26T00:00:00Z", variants: { pageInfo: { hasNextPage: false }, nodes: [{ id: "gid://shopify/ProductVariant/7", title: "S", sku: "a", price: "10.00", inventoryQuantity: 3, inventoryItem: { tracked: true } }] } }],
      },
    },
  });
  it("gives the webhook shape and the next id", () => {
    const r = readProductPage(page(true));
    expect(r?.nextAfterId).toBe("42");
    expect(r?.stock.get("7")).toBe(3);
    expect(r?.products[0]).toMatchObject({ status: "active", updated_at: "2026-12-26T00:00:00Z" });
    expect(readProductPage(page(false))?.nextAfterId).toBeNull();
  });
  it("refuses an answer with errors", () => {
    expect(readProductPage({ errors: [{ message: "x" }] })).toBeNull();
  });
});
