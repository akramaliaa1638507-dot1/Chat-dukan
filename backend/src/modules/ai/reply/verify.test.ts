import { describe, expect, it } from "vitest";
import {
  allowedNumbers,
  canonNumber,
  numbersIn,
  toPlainDigits,
  verifyReplyText,
} from "./verify.js";
import { MAX_REPLY_CHARS } from "./schema.js";

const view = {
  mode: "confirm_summary",
  currency: "PKR",
  subtotal: "1250.50",
  payments: ["cash_on_delivery"],
  lines: [
    { name: "Sugar 1kg", quantity: 2, unit: "kg", unit_price: "625.25", line_total: "1250.50" },
  ],
};

describe("numbers", () => {
  it("maps Urdu and Persian digits and marks to plain ones", () => {
    expect(toPlainDigits("١٢٥٠ ۱۲۵۰ ١٢٥٠٫٥٠")).toBe("1250 1250 1250.50");
  });
  it("treats grouping, trailing zeros and leading zeros as the same number", () => {
    expect(canonNumber("1,250.50")).toBe("1250.5");
    expect(canonNumber("1250.00")).toBe("1250");
    expect(canonNumber("01250")).toBe("1250");
    expect(canonNumber("100")).toBe("100");
  });
  it("finds the numbers of a text and ignores list markers at the start of a line", () => {
    expect(numbersIn("1. Sugar 2 kg\n2) Rs 1,250.50")).toEqual(["2", "1250.5"]);
    expect(numbersIn("Total 500.")).toEqual(["500"]);
  });
  it("collects the numbers of the facts, from numbers and from texts", () => {
    const a = allowedNumbers(view);
    expect(a.has("2")).toBe(true);
    expect(a.has("1250.5")).toBe(true);
    expect(a.has("625.25")).toBe(true);
    expect(a.has("1")).toBe(true); // from the name "Sugar 1kg"
    expect(a.has("999")).toBe(false);
  });
});

describe("verifyReplyText", () => {
  it("accepts a text whose numbers all come from the facts, in any digit style", () => {
    expect(
      verifyReplyText("Sugar 1kg x 2 = Rs 1,250.50. Cash on delivery. Confirm?", view),
    ).toBeNull();
    expect(verifyReplyText("کل رقم ١٢٥٠٫٥٠ روپے ہے۔ کیا آرڈر کنفرم کروں؟", view)).toBeNull();
    expect(verifyReplyText("1. Sugar 1kg\n2. Total 1250.5", view)).toBeNull();
  });
  it("refuses a number the facts do not hold (a made-up price, a made-up count)", () => {
    expect(verifyReplyText("Total Rs 1,200", view)).toBe("number");
    expect(verifyReplyText("You have 3 items", view)).toBe("number");
    expect(verifyReplyText("Delivery in 2 to 3 days", view)).toBe("number");
  });
  it("refuses links, markup, control characters, empty and too long texts", () => {
    expect(verifyReplyText("Pay at https://x.example", view)).toBe("link");
    expect(verifyReplyText("Visit shop.com", view)).toBe("link");
    expect(verifyReplyText("<b>hi</b>", view)).toBe("markup");
    expect(verifyReplyText("hi\u0000there", view)).toBe("control");
    expect(verifyReplyText("   ", view)).toBe("empty");
    expect(verifyReplyText("a".repeat(MAX_REPLY_CHARS + 1), view)).toBe("too_long");
  });
  it("refuses a payment method the facts do not hold, in Latin and Urdu script", () => {
    expect(verifyReplyText("You can pay by JazzCash", view)).toBe("payment_claim");
    expect(verifyReplyText("Send an advance payment please", view)).toBe("payment_claim");
    expect(verifyReplyText("ایزی پیسہ پر بھیج دیں", view)).toBe("payment_claim");
  });
  it("allows a payment name that the facts themselves hold", () => {
    expect(verifyReplyText("Pay by JazzCash", { ...view, payments: ["JazzCash"] })).toBeNull();
  });
});
