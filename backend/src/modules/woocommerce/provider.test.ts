import { describe, expect, it } from "vitest";
import { createWooCommerceProvider, isWooPing } from "./provider.js";

const headers = { "x-wc-webhook-topic": "product.updated", "x-wc-webhook-source": "https://shop.example.com/", "x-wc-webhook-delivery-id": "d1" };

describe("woocommerce webhooks", () => {
  it("answers only the exact ping without a signature", () => {
    expect(isWooPing(Buffer.from("webhook_id=19"))).toBe(true);
    for (const no of ["webhook_id=19&id=1", "webhook_id=abc", '{"id":1}', ""]) expect(isWooPing(Buffer.from(no))).toBe(false);
  });
  it("keeps only the product id", () => {
    const p = createWooCommerceProvider().parse(Buffer.from('{"id":10,"name":"Shirt"}'), headers);
    expect(p.externalAccountId).toBe("https://shop.example.com");
    expect(p.payload).toEqual({ store_url: "https://shop.example.com", product_id: 10 });
  });
  it("refuses a body without a product id", () => {
    expect(() => createWooCommerceProvider().parse(Buffer.from("{}"), headers)).toThrow();
  });
});
