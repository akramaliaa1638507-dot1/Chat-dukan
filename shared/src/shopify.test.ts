import { describe, expect, it } from "vitest";
import { shopifyOrderState } from "./shopify.js";

describe("shopify order state", () => {
  it("puts a problem before the plain status", () => {
    expect(shopifyOrderState({ status: "created", error_code: "cancel_failed" })).toBe("cancelFailed");
    expect(shopifyOrderState({ status: "sending", error_code: "cancel_unconfirmed" })).toBe("notSure");
  });
  it("tells a refused order from one cancelled before sending", () => {
    expect(shopifyOrderState({ status: "failed", error_code: "tax_not_supported" })).toBe("notSent");
    expect(shopifyOrderState({ status: "failed", error_code: "order_cancelled" })).toBe("notNeeded");
    expect(shopifyOrderState({ status: "pending", error_code: null })).toBe("waiting");
  });
});
