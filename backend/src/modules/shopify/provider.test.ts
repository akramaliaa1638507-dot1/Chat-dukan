import { describe, expect, it } from "vitest";
import { createShopifyProvider } from "./provider.js";

const headers = (topic: string) => ({ "x-shopify-topic": topic, "x-shopify-shop-domain": "demo.myshopify.com", "x-shopify-webhook-id": "w1", "x-shopify-triggered-at": "2026-12-26T10:00:00Z" });
const parse = (topic: string, body: unknown) => createShopifyProvider().parse(Buffer.from(JSON.stringify(body)), headers(topic));

describe("shopify provider", () => {
  it("keeps a product body and dedupes per store", () => {
    const p = parse("products/update", { id: 1, title: "Shirt" });
    expect(p.dedupeKey).toBe("demo.myshopify.com:w1");
    expect(p.externalAccountId).toBe("demo.myshopify.com");
    expect(p.payload).toMatchObject({ product: { title: "Shirt" } });
  });
  it("does not keep personal data", () => {
    for (const topic of ["app/uninstalled", "customers/redact", "customers/data_request"]) {
      expect(JSON.stringify(parse(topic, { shop_domain: "demo.myshopify.com", email: "a@example.com" }).payload)).not.toContain("a@example.com");
    }
  });
  it("refuses a body of another store", () => {
    expect(() => parse("shop/redact", { shop_domain: "other.myshopify.com" })).toThrow();
  });
});
