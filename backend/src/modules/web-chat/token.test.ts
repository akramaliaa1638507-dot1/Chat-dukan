import { describe, expect, it } from "vitest";
import { issueVisitorToken, verifyVisitorToken } from "./token.js";

const SECRET = "s".repeat(40);
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VISITOR = "11111111-2222-4333-8444-555555555555";

describe("visitor token", () => {
  it("round trips: the visitor id comes back for the same shop", () => {
    const t = issueVisitorToken(SECRET, SHOP_A, VISITOR);
    expect(t).toMatch(/^v1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(verifyVisitorToken(SECRET, SHOP_A, t)).toBe(VISITOR);
  });

  it("makes a fresh visitor id each time and carries nothing else", () => {
    const a = issueVisitorToken(SECRET, SHOP_A);
    const b = issueVisitorToken(SECRET, SHOP_A);
    expect(a).not.toBe(b);
    expect(a).not.toContain(SHOP_A);
  });

  it("a token of one shop is worthless on another", () => {
    const t = issueVisitorToken(SECRET, SHOP_A, VISITOR);
    expect(verifyVisitorToken(SECRET, SHOP_B, t)).toBeNull();
  });

  it("a token signed with another secret is refused", () => {
    expect(
      verifyVisitorToken("x".repeat(40), SHOP_A, issueVisitorToken(SECRET, SHOP_A, VISITOR)),
    ).toBeNull();
  });

  it("changing the visitor id or the signature is refused", () => {
    const t = issueVisitorToken(SECRET, SHOP_A, VISITOR);
    const parts = t.split(".");
    expect(
      verifyVisitorToken(SECRET, SHOP_A, `v1.22222222-2222-4222-8222-222222222222.${parts[2]}`),
    ).toBeNull();
    expect(
      verifyVisitorToken(SECRET, SHOP_A, `v1.${VISITOR}.${(parts[2] as string).slice(0, -1)}A`),
    ).toBeNull();
    expect(verifyVisitorToken(SECRET, SHOP_A, `v2.${VISITOR}.${parts[2]}`)).toBeNull();
  });

  it("garbage never throws", () => {
    for (const bad of [
      undefined,
      "",
      "x",
      "v1",
      "v1..",
      "v1.a.b",
      "v1.a.b.c",
      "a".repeat(500),
      "v1." + VISITOR + ".",
    ]) {
      expect(verifyVisitorToken(SECRET, SHOP_A, bad), String(bad).slice(0, 20)).toBeNull();
    }
  });
});
