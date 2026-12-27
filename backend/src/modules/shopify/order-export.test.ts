import { describe, expect, it } from "vitest";
import { buildOrderCreate } from "./order-export.js";

const order = { id: "11111111-2222-4333-8444-555555555555", orderNumber: 7, currency: "PKR", discountMinor: 0, deliveryFeeMinor: 15000, taxMinor: 0, items: [{ variantId: "v1", quantity: 2, unitPriceMinor: 100050 }] };
const refs = new Map([["v1", "99"]]);

describe("order for Shopify", () => {
  it("sends items, exact amounts, the delivery fee and no customer data", () => {
    const r = buildOrderCreate(order, refs);
    const text = JSON.stringify(r);
    expect(r.ok).toBe(true);
    expect(text).toContain("gid://shopify/ProductVariant/99");
    expect(text).toContain('"amount":"1000.5"');
    expect(text).toContain('"amount":"150"');
    expect(text).not.toContain("customer");
    expect(text).not.toContain("shippingAddress");
  });
  it("refuses what it cannot send exactly", () => {
    expect(buildOrderCreate({ ...order, items: [] }, refs)).toEqual({ ok: false, reason: "no_items" });
    expect(buildOrderCreate(order, new Map())).toEqual({ ok: false, reason: "not_store_item" });
    expect(buildOrderCreate({ ...order, discountMinor: 1 }, refs)).toEqual({ ok: false, reason: "discount_not_supported" });
    expect(buildOrderCreate({ ...order, taxMinor: 1 }, refs)).toEqual({ ok: false, reason: "tax_not_supported" });
  });
});
