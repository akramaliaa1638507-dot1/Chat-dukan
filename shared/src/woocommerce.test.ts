import { describe, expect, it } from "vitest";
import { woocommerceConnectionStateSchema, woocommerceOrdersSchema } from "./woocommerce.js";

const account = { id: "11111111-1111-4111-8111-111111111111", status: "connected", store_url: "https://shop.example", last_error: "webhooks_failed", last_sync_at: null };

describe("woocommerce API shapes (phase 198)", () => {
  it("accepts the state with its problem code and update time", () => {
    expect(woocommerceConnectionStateSchema.safeParse({ configured: true, accounts: [account] }).success).toBe(true);
  });
  it("refuses a state or order row with anything extra", () => {
    expect(woocommerceConnectionStateSchema.safeParse({ configured: true, accounts: [{ ...account, consumer_key: "x" }] }).success).toBe(false);
    expect(woocommerceOrdersSchema.safeParse({ orders: [{ order_id: account.id, order_number: 1, status: "created", error_code: null, phone: "1" }] }).success).toBe(false);
  });
});
