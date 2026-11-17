import { describe, expect, it } from "vitest";
import { hashToolInput } from "./hash.js";

describe("hashToolInput", () => {
  it("is the same for the same data whatever the key order", () => {
    expect(hashToolInput({ a: 1, b: { c: [1, 2], d: "x" } })).toBe(
      hashToolInput({ b: { d: "x", c: [1, 2] }, a: 1 }),
    );
  });
  it("changes when the data changes", () => {
    expect(hashToolInput({ a: 1 })).not.toBe(hashToolInput({ a: 2 }));
    expect(hashToolInput([1, 2])).not.toBe(hashToolInput([2, 1]));
    expect(hashToolInput({ a: "1" })).not.toBe(hashToolInput({ a: 1 }));
  });
  it("is 64 hex characters and handles odd values", () => {
    expect(hashToolInput({})).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToolInput(null)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToolInput("text")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToolInput(undefined)).toMatch(/^[0-9a-f]{64}$/);
  });
});
