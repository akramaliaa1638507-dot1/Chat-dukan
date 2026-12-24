import { describe, expect, it } from "vitest";
import {
  canDecideRecommendation,
  canManageAssistant,
  checkConvertAmount,
  minorToText,
} from "./view.js";

const rec = { currency: "PKR", max_refundable_minor: 500000 };

describe("amount check (phase 126)", () => {
  it("accepts an amount up to the ceiling, with or without commas and decimals", () => {
    expect(checkConvertAmount("5000", rec)).toEqual({ ok: true, amountMinor: 500000 });
    expect(checkConvertAmount("5,000.00", rec)).toEqual({ ok: true, amountMinor: 500000 });
    expect(checkConvertAmount("12.5", rec)).toEqual({ ok: true, amountMinor: 1250 });
    expect(checkConvertAmount(" 0.01 ", rec)).toEqual({ ok: true, amountMinor: 1 });
  });
  it("refuses zero, text, negatives and too many decimals as a bad amount", () => {
    for (const bad of ["", "0", "0.00", "abc", "-5", "5,00,0x", "1.234", "1e3"])
      expect(checkConvertAmount(bad, rec), bad).toEqual({ ok: false, code: "bad_amount" });
  });
  it("refuses more than the ceiling", () => {
    expect(checkConvertAmount("5000.01", rec)).toEqual({ ok: false, code: "amount_too_high" });
    expect(checkConvertAmount("99999999", rec)).toEqual({ ok: false, code: "amount_too_high" });
  });
  it("an unknown currency is a bad amount, never a guess", () => {
    expect(checkConvertAmount("5", { currency: "ZZZ", max_refundable_minor: 500 })).toEqual({
      ok: false,
      code: "bad_amount",
    });
  });
});

describe("minor units back to text", () => {
  it("whole amounts have no decimals and others keep them", () => {
    expect(minorToText(500000, "PKR")).toBe("5000");
    expect(minorToText(1250, "PKR")).toBe("12.50");
    expect(minorToText(5, "PKR")).toBe("0.05");
    expect(minorToText(100, "PKR")).toBe("1");
  });
  it("what the screen shows as the default is accepted by the check", () => {
    for (const m of [1, 5, 99, 100, 1250, 500000])
      expect(
        checkConvertAmount(minorToText(m, "PKR"), {
          currency: "PKR",
          max_refundable_minor: 500000,
        }),
      ).toEqual({ ok: true, amountMinor: m });
  });
});

describe("who may decide", () => {
  const open = { status: "open", kind: "refund", payment_id: "p" } as const;
  it("only an open refund advice, and only with refunds.approve", () => {
    expect(canDecideRecommendation(open, ["payments.read", "refunds.approve"])).toBe(true);
    expect(canDecideRecommendation(open, ["payments.read"])).toBe(false);
    expect(canDecideRecommendation({ ...open, status: "dismissed" }, ["refunds.approve"])).toBe(
      false,
    );
    expect(canDecideRecommendation({ ...open, status: "converted" }, ["refunds.approve"])).toBe(
      false,
    );
    expect(canDecideRecommendation({ ...open, kind: "restock" }, ["refunds.approve"])).toBe(false);
    expect(canDecideRecommendation({ ...open, payment_id: null }, ["refunds.approve"])).toBe(false);
  });
  it("the set-up needs ai.manage", () => {
    expect(canManageAssistant(["ai.manage"])).toBe(true);
    expect(canManageAssistant(["ai.use", "ai.approve"])).toBe(false);
  });
});
