import { describe, expect, it } from "vitest";
import { decideUsage, limitFor, nearLimit, planInForce } from "./plan-rules.js";

describe("plan rules", () => {
  it("keeps a late payer only during grace", () => {
    expect(planInForce({ status: "grace", graceUntilMs: 10 }, 9)).toBe(true);
    expect(planInForce({ status: "grace", graceUntilMs: 10 }, 10)).toBe(false);
    expect(planInForce({ status: "expired", graceUntilMs: 99 }, 1)).toBe(false);
  });
  it("ends a paid period on its own, after the renewal leeway", () => {
    const sub = { status: "active" as const, graceUntilMs: null, periodEndMs: 1000 };
    expect(planInForce(sub, 1000 + 3 * 86_400_000 - 1)).toBe(true);
    expect(planInForce(sub, 1000 + 3 * 86_400_000)).toBe(false);
  });
  it("prefers the shop's exception", () => {
    expect(limitFor({ sms: 5 }, { sms: 0 }, "sms")).toBe(0);
    expect(limitFor({ sms: 5 }, { sms: null }, "sms")).toBeNull();
    expect(limitFor({}, {}, "sms")).toBe(0);
  });
  it("refuses what does not fit", () => {
    expect(decideUsage({ inForce: true, limit: 5, used: 4, quantity: 1 })).toEqual({ allowed: true, remaining: 0 });
    expect(decideUsage({ inForce: true, limit: 5, used: 4, quantity: 2 })).toEqual({ allowed: false, reason: "limit_reached", remaining: 1 });
    expect(decideUsage({ inForce: false, limit: null, used: 0, quantity: 1 }).allowed).toBe(false);
    expect(nearLimit(4, 5)).toBe(true);
  });
});
