import { describe, expect, it } from "vitest";
import { buildWooOrder } from "./order-export.js";
import { createWooCommerceExportHandler } from "./orders.js";

const order = { id: "o1", orderNumber: 3, currency: "PKR", discountMinor: 0, deliveryFeeMinor: 10000, taxMinor: 0, items: [{ variantId: "v1", quantity: 2, unitPriceMinor: 50000 }] };

describe("woocommerce order", () => {
  it("sends a variation with exact totals and no customer data", () => {
    const text = JSON.stringify(buildWooOrder(order, new Map([["v1", { productId: "10", variantId: "11" }]])));
    expect(text).toContain('"product_id":10');
    expect(text).toContain('"variation_id":11');
    expect(text).toContain('"total":"1000"');
    expect(text).not.toContain("billing");
  });
  it("refuses an item that is not from the store", () => {
    expect(buildWooOrder(order, new Map())).toEqual({ ok: false, reason: "not_store_item" });
  });
  it("never sends a second time after a lost answer", async () => {
    const calls: string[] = [];
    const q = {
      query: async (sql: string) => {
        if (sql.includes("from public.integration_accounts")) return { rows: [{ id: "a1", url: "https://shop.example.com" }] };
        if (sql.includes("from public.orders")) return { rows: [{ status: "accepted", number: "3", currency: "PKR", discount: "0", delivery: "0", tax: "0", created_at: new Date() }] };
        if (sql.includes("from public.order_items")) return { rows: [{ variant_id: "v1", quantity: 1, price: "100", external_id: "10", product_external_id: "10" }] };
        if (sql.startsWith("select status")) return { rows: [{ status: "sending" }] };
        return { rows: [] };
      },
    };
    const handler = createWooCommerceExportHandler(
      {
        credentials: { get: async () => '{"consumer_key":"a","consumer_secret":"b"}' },
        client: { createOrder: async () => (calls.push("create"), "1"), findOrder: async () => (calls.push("find"), null) } as never,
      },
      { commit: async () => [] },
    );
    await handler({ shopId: "s1", event: { payload: { order_id: "o1" } }, inTx: (fn: (x: typeof q) => unknown) => fn(q) } as never);
    expect(calls).toEqual(["find"]);
  });
});
