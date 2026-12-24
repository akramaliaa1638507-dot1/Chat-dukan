import { describe, expect, it } from "vitest";
import { checkMemoryText, normalizeMemoryText } from "./rules.js";

describe("checkMemoryText", () => {
  it("accepts a short business fact and normalizes white space", () => {
    expect(checkMemoryText("  We close\n on   Fridays at 5 pm.  ")).toEqual({
      ok: true,
      text: "We close on Fridays at 5 pm.",
    });
    expect(normalizeMemoryText("a\t\tb")).toBe("a b");
  });
  it("accepts Urdu text, prices and short numbers", () => {
    expect(checkMemoryText("ہم جمعہ کو شام 5 بجے بند کرتے ہیں").ok).toBe(true);
    expect(checkMemoryText("Delivery fee is 250 rupees, free above 5,000").ok).toBe(true);
    expect(checkMemoryText("Order limit 100000").ok).toBe(true);
  });
  it("refuses a text that is too short or too long", () => {
    expect(checkMemoryText(" ab ")).toEqual({ ok: false, problem: "too_short" });
    expect(checkMemoryText("a ".repeat(300))).toEqual({ ok: false, problem: "too_long" });
  });
  it("refuses an email address", () => {
    expect(checkMemoryText("Mail ali@example.com for wholesale")).toEqual({
      ok: false,
      problem: "looks_like_email",
    });
  });
  it("refuses a long number even with separators, and in Urdu digits", () => {
    expect(checkMemoryText("Call 0300-123 45 678")).toEqual({
      ok: false,
      problem: "looks_like_number",
    });
    expect(checkMemoryText("Card 4111 1111 1111 1111")).toEqual({
      ok: false,
      problem: "looks_like_number",
    });
    expect(checkMemoryText("+92 (300) 1234567")).toEqual({
      ok: false,
      problem: "looks_like_number",
    });
    expect(checkMemoryText("فون ۰۳۰۰۱۲۳۴۵۶۷")).toEqual({ ok: false, problem: "looks_like_number" });
  });
  it("refuses a token that looks like a key", () => {
    expect(checkMemoryText("The key is abcdefghijklmnopqrstuvwxyzabcdef12")).toEqual({
      ok: false,
      problem: "looks_like_secret",
    });
    expect(checkMemoryText("token sk_live_abcdefghijklmnopqrstuvwxyz_0123")).toEqual({
      ok: false,
      problem: "looks_like_secret",
    });
  });
});
