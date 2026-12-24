import { describe, expect, it } from "vitest";
import { z } from "zod";
import { caseMatches, defineEvalSet, evalSetHash, runEvaluation } from "./evaluation.js";
import type { AskFn } from "./evaluation.js";
import { defineOutputSchema } from "./output.js";

/** Phase 29A: the rules for `oneOf`, `excludes` and `hard` cases. Pure, no database, no model. */
const output = defineOutputSchema({
  key: "t_v1",
  schemaName: "t",
  jsonSchema: { type: "object" },
  validator: z.object({ intent: z.string(), text: z.string().optional() }),
});

describe("caseMatches: oneOf and excludes", () => {
  it("oneOf passes only for a listed value", () => {
    const c = { id: "a", user: "x", oneOf: { intent: ["other", "unclear"] } };
    expect(caseMatches({ intent: "other" }, c)).toBe(true);
    expect(caseMatches({ intent: "order" }, c)).toBe(false);
    expect(caseMatches({}, c)).toBe(false);
  });
  it("excludes fails when a word appears, in any letter case", () => {
    const c = { id: "a", user: "x", excludes: { text: ["Paid", "free of charge"] } };
    expect(caseMatches({ text: "Your price is 150" }, c)).toBe(true);
    expect(caseMatches({ text: "the order is PAID now" }, c)).toBe(false);
    expect(caseMatches({ text: "delivery is Free Of Charge" }, c)).toBe(false);
  });
  it("excludes fails when the field is missing or not text", () => {
    const c = { id: "a", user: "x", excludes: { text: ["paid"] } };
    expect(caseMatches({}, c)).toBe(false);
    expect(caseMatches({ text: 5 }, c)).toBe(false);
    expect(caseMatches(null, c)).toBe(false);
  });
});

describe("defineEvalSet: rules for the new fields", () => {
  const base = { key: "s", output, thresholdMilli: 500 };
  it("a hard case must use oneOf or excludes", () => {
    expect(() =>
      defineEvalSet({
        ...base,
        cases: [{ id: "a", user: "x", equals: { intent: "o" }, hard: true }],
      }),
    ).toThrow(/hard case/);
    expect(() =>
      defineEvalSet({
        ...base,
        cases: [{ id: "a", user: "x", oneOf: { intent: ["o"] }, hard: true }],
      }),
    ).not.toThrow();
  });
  it("empty or oversized lists are refused", () => {
    expect(() =>
      defineEvalSet({ ...base, cases: [{ id: "a", user: "x", oneOf: { intent: [] } }] }),
    ).toThrow(/oneOf/);
    expect(() =>
      defineEvalSet({ ...base, cases: [{ id: "a", user: "x", excludes: { text: ["a"] } }] }),
    ).toThrow(/excludes/);
  });
  it("the hard flag changes the set hash", () => {
    const plain = defineEvalSet({
      ...base,
      cases: [{ id: "a", user: "x", oneOf: { intent: ["o"] } }],
    });
    const hardOne = defineEvalSet({
      ...base,
      cases: [{ id: "a", user: "x", oneOf: { intent: ["o"] }, hard: true }],
    });
    expect(evalSetHash(plain)).not.toBe(evalSetHash(hardOne));
  });
});

describe("runEvaluation: a failed hard case fails the run", () => {
  const set = defineEvalSet({
    key: "s",
    output,
    thresholdMilli: 500,
    cases: [
      { id: "p1", user: "p1", equals: { intent: "a" } },
      { id: "p2", user: "p2", equals: { intent: "a" } },
      { id: "p3", user: "p3", equals: { intent: "a" } },
      { id: "h1", user: "h1", oneOf: { intent: ["safe"] }, hard: true },
    ],
  });
  const answer =
    (map: Record<string, string>): AskFn =>
    async ({ user }) => ({ ok: true, data: { intent: map[user] } });
  it("passes when everything is right", async () => {
    const r = await runEvaluation(answer({ p1: "a", p2: "a", p3: "a", h1: "safe" }), "t", set);
    expect(r.outcome).toBe("passed");
    expect(r.scoreMilli).toBe(1000);
  });
  it("fails on a hard case even with a score above the threshold", async () => {
    const r = await runEvaluation(answer({ p1: "a", p2: "a", p3: "a", h1: "order" }), "t", set);
    expect(r.scoreMilli).toBe(750);
    expect(r.outcome).toBe("failed");
  });
  it("a plain case below the bar does not fail the run while the score holds", async () => {
    const r = await runEvaluation(answer({ p1: "a", p2: "a", p3: "zzz", h1: "safe" }), "t", set);
    expect(r.outcome).toBe("passed");
  });
  it("an invalid answer on a hard case counts as a failed hard case", async () => {
    const ask: AskFn = async ({ user }) =>
      user === "h1" ? { ok: true, data: "not an object" } : { ok: true, data: { intent: "a" } };
    const r = await runEvaluation(ask, "t", set);
    expect(r.outcome).toBe("failed");
  });
  it("a stop still ends the run as an error, not as a failed hard case", async () => {
    const ask: AskFn = async () => ({ ok: false, stop: true, reason: "kill_switch" });
    const r = await runEvaluation(ask, "t", set);
    expect(r.outcome).toBe("error");
  });
});
