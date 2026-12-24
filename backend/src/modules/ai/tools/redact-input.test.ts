import { describe, expect, it } from "vitest";
import { MAX_REDACTED_BYTES, redactToolInput } from "./redact-input.js";

describe("redactToolInput", () => {
  const ID = "11111111-1111-4111-8111-111111111111";
  it("keeps ids, numbers, booleans and null, and replaces every other string by its length", () => {
    expect(
      redactToolInput({ id: ID, n: 5, ok: true, none: null, text: "hello", urdu: "سلام" }),
    ).toEqual({ id: ID, n: 5, ok: true, none: null, text: "[text:5]", urdu: "[text:4]" });
  });
  it("walks lists and nested objects, with caps on depth, items and keys", () => {
    const r = redactToolInput({
      a: { b: { c: { d: { e: "deep text" } } } },
      list: Array.from({ length: 25 }, (_, i) => `item ${i}`),
    });
    expect(JSON.stringify(r)).not.toContain("deep text");
    expect(JSON.stringify(r)).toContain("[deep]");
    expect((r["list"] as unknown[]).length).toBe(21);
    expect((r["list"] as unknown[])[20]).toBe("[+5 more]");
    const many = redactToolInput(
      Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i])),
    );
    expect(Object.keys(many).length).toBe(21);
    expect(many["_more_keys"]).toBe(10);
  });
  it("always returns an object, for a string, a list, a number or nothing", () => {
    expect(redactToolInput("secret")).toEqual({ value: "[text:6]" });
    expect(redactToolInput([1, "a"])).toEqual({ value: [1, "[text:1]"] });
    expect(redactToolInput(undefined)).toEqual({ value: "[unsupported]" });
    expect(redactToolInput(Number.NaN)).toEqual({ value: "[number]" });
  });
  it("never keeps a long key or a phone number", () => {
    const r = redactToolInput({ ["k".repeat(100)]: "0300 1234567" });
    expect(Object.keys(r)[0]!.length).toBe(40);
    expect(JSON.stringify(r)).not.toContain("0300");
  });
  it("is cut to a small marker when it would be too big", () => {
    const big = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [
        `${"k".repeat(38)}${String(i).padStart(2, "0")}`,
        Array.from({ length: 20 }, () => 1234567890123),
      ]),
    );
    const r = redactToolInput(big);
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThanOrEqual(MAX_REDACTED_BYTES);
    expect(r).toEqual({ _truncated: true });
  });
});
