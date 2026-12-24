import { describe, expect, it } from "vitest";
import {
  setBudgetRequestSchema,
  setKillSwitchRequestSchema,
  usageQuerySchema,
} from "./ai-limits.js";

describe("ai limits schemas", () => {
  const ok = {
    agent_kind: "customer_chat",
    period: "day",
    limit_micros: 1000,
    max_run_micros: 100,
    max_steps: 5,
  };
  it("accepts a good budget and refuses a run limit above the period limit", () => {
    expect(setBudgetRequestSchema.safeParse(ok).success).toBe(true);
    expect(setBudgetRequestSchema.safeParse({ ...ok, max_run_micros: 2000 }).success).toBe(false);
  });
  it("refuses floats, negatives, other agent kinds and extra keys (no shop id from the body)", () => {
    expect(setBudgetRequestSchema.safeParse({ ...ok, limit_micros: 1.5 }).success).toBe(false);
    expect(setBudgetRequestSchema.safeParse({ ...ok, limit_micros: -1 }).success).toBe(false);
    expect(
      setBudgetRequestSchema.safeParse({ ...ok, agent_kind: "company_assistant" }).success,
    ).toBe(false);
    expect(setBudgetRequestSchema.safeParse({ ...ok, shop_id: "x" }).success).toBe(false);
    expect(setBudgetRequestSchema.safeParse({ ...ok, max_steps: 51 }).success).toBe(false);
  });
  it("kill switch needs a reason and a known state", () => {
    expect(setKillSwitchRequestSchema.safeParse({ state: "blocked", reason: "x" }).success).toBe(
      true,
    );
    expect(setKillSwitchRequestSchema.safeParse({ state: "blocked", reason: "  " }).success).toBe(
      false,
    );
    expect(setKillSwitchRequestSchema.safeParse({ state: "paused", reason: "x" }).success).toBe(
      false,
    );
    expect(
      setKillSwitchRequestSchema.safeParse({
        state: "blocked",
        reason: "x",
        scope_type: "platform",
      }).success,
    ).toBe(false);
  });
  it("usage days default to 30 and stop at 90", () => {
    expect(usageQuerySchema.parse({}).days).toBe(30);
    expect(usageQuerySchema.safeParse({ days: "91" }).success).toBe(false);
    expect(usageQuerySchema.safeParse({ days: "0" }).success).toBe(false);
  });
});
