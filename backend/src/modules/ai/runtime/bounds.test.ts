import { describe, expect, it } from "vitest";
import { DEFAULT_BOUNDS, HARD_LIMITS, resolveBounds } from "./bounds.js";

describe("resolveBounds", () => {
  it("uses the defaults of docs/05 (6 steps, 10 tool calls) and needs a cost bound", () => {
    expect(resolveBounds({ maxCostMicros: 500_000 })).toEqual({
      ...DEFAULT_BOUNDS,
      maxCostMicros: 500_000,
    });
    expect(DEFAULT_BOUNDS.maxSteps).toBe(6);
    expect(DEFAULT_BOUNDS.maxToolCalls).toBe(10);
  });
  it("cuts values down to the hard ceilings, which match the database checks", () => {
    const b = resolveBounds({
      maxCostMicros: 1,
      maxSteps: 5000,
      maxToolCalls: 5000,
      maxCallsPerTurn: 50,
      maxTokens: 9e9,
      maxWallMs: 9e9,
    });
    expect(b).toEqual({
      maxSteps: 100,
      maxToolCalls: 100,
      maxCallsPerTurn: 10,
      maxTokens: 1_000_000,
      maxWallMs: 900_000,
      maxCostMicros: 1,
    });
    expect(HARD_LIMITS.maxSteps).toBe(100);
    expect(HARD_LIMITS.maxToolCalls).toBe(100);
  });
  it("allows a cost bound of 0 (the run stops before its first step) and 0 tool calls", () => {
    expect(resolveBounds({ maxCostMicros: 0, maxToolCalls: 0 })).toMatchObject({
      maxCostMicros: 0,
      maxToolCalls: 0,
    });
  });
  it("throws on a bound that is not a whole number or is too small", () => {
    for (const bad of [
      { maxSteps: 0 },
      { maxSteps: 1.5 },
      { maxSteps: Number.NaN },
      { maxTokens: -1 },
      { maxWallMs: 0 },
      { maxCallsPerTurn: 0 },
      { maxToolCalls: -1 },
      { maxCostMicros: -1 },
      { maxCostMicros: 0.5 },
      { maxCostMicros: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => resolveBounds({ maxCostMicros: 1, ...bad }), JSON.stringify(bad)).toThrow();
    }
  });
});
