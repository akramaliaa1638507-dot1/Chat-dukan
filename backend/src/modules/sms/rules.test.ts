import { describe, expect, it } from "vitest";
import { isSendableNumber, orderSms, safeShopName, smsSegments } from "./rules.js";

describe("sms rules", () => {
  it("counts parts for Latin and Urdu", () => {
    expect(smsSegments("a".repeat(160))).toBe(1);
    expect(smsSegments("a".repeat(161))).toBe(2);
    expect(smsSegments("ا".repeat(71))).toBe(2);
  });
  it("sends only to Pakistani mobiles", () => {
    expect(isSendableNumber("+923001234567")).toBe(true);
    expect(isSendableNumber("+14155550100")).toBe(false);
  });
  it("strips links and phone numbers from the shop name", () => {
    expect(safeShopName("Ali http://x.pk")).toBe("Ali http x pk");
    expect(safeShopName("Call 0300 1234567")).toBe("Call");
  });
  it("builds a message without private details", () => {
    expect(orderSms({ shopName: "Ali Store", orderRef: "A-12", event: "accepted", language: "en" })).toBe("Ali Store: your order A-12 was accepted.");
  });
});
