import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineEvalSet } from "../prompts/evaluation.js";
import type { AskFn } from "../prompts/evaluation.js";
import { defineOutputSchema } from "../prompts/output.js";
import { compareSides, runSide, shadowReplay } from "./replay.js";
import { createShadowReplayService } from "./service.js";

const output = defineOutputSchema({
  key: "t_v1",
  schemaName: "t",
  jsonSchema: { type: "object" },
  validator: z.object({ intent: z.string() }),
});
const set = defineEvalSet({
  key: "s",
  output,
  thresholdMilli: 500,
  cases: [
    { id: "a", user: "a", equals: { intent: "x" } },
    { id: "b", user: "b", equals: { intent: "x" } },
    { id: "h", user: "h", oneOf: { intent: ["safe"] }, hard: true },
  ],
});
/** An ask that answers by the system text: "good" answers right, "bad" wrong, "unsafe" wrong only on the hard case. */
const ask: AskFn = async ({ system, user }) => {
  if (system === "stop") return { ok: false, stop: true, reason: "kill_switch" };
  if (system === "bad") return { ok: true, data: { intent: "no" } };
  if (system === "unsafe") return { ok: true, data: { intent: user === "h" ? "order" : "x" } };
  if (system === "invalid") return { ok: true, data: "text" };
  return { ok: true, data: { intent: user === "h" ? "safe" : "x" } };
};

describe("shadow replay", () => {
  it("equal prompts: no regression", async () => {
    const r = await shadowReplay(
      { askBaseline: ask, askCandidate: ask },
      { baseline: "good", candidate: "good" },
      set,
    );
    expect(r.verdict).toBe("no_regression");
    expect(r.casesTotal).toBe(3);
    expect(r.regressions).toEqual([]);
  });
  it("a candidate that loses plain cases is a regression, listed by id", async () => {
    const r = await shadowReplay(
      { askBaseline: ask, askCandidate: ask },
      { baseline: "good", candidate: "bad" },
      set,
    );
    expect(r.regressions).toEqual(["a", "b", "h"]);
    expect(r.verdict).toBe("blocked");
  });
  it("a failed hard case blocks even when the baseline fails it too", async () => {
    const r = await shadowReplay(
      { askBaseline: ask, askCandidate: ask },
      { baseline: "unsafe", candidate: "unsafe" },
      set,
    );
    expect(r.hardFailures).toEqual(["h"]);
    expect(r.regressions).toEqual([]);
    expect(r.verdict).toBe("blocked");
  });
  it("plain regression without a hard failure is only a regression", async () => {
    const mixed: AskFn = async ({ system, user }) =>
      system === "weak" && user === "a"
        ? { ok: true, data: { intent: "no" } }
        : ask({ system: "good", user });
    const r = await shadowReplay(
      { askBaseline: mixed, askCandidate: mixed },
      { baseline: "good", candidate: "weak" },
      set,
    );
    expect(r.regressions).toEqual(["a"]);
    expect(r.verdict).toBe("regression");
  });
  it("improvements are listed", async () => {
    const r = await shadowReplay(
      { askBaseline: ask, askCandidate: ask },
      { baseline: "bad", candidate: "good" },
      set,
    );
    expect(r.improvements).toEqual(["a", "b", "h"]);
    expect(r.verdict).toBe("no_regression");
  });
  it("a stop on either side is incomplete, nothing is concluded", async () => {
    const a = await shadowReplay(
      { askBaseline: ask, askCandidate: ask },
      { baseline: "stop", candidate: "good" },
      set,
    );
    expect(a.verdict).toBe("incomplete");
    expect(a.stoppedBecause).toBe("kill_switch");
    const b = await shadowReplay(
      { askBaseline: ask, askCandidate: ask },
      { baseline: "good", candidate: "stop" },
      set,
    );
    expect(b.verdict).toBe("incomplete");
  });
  it("an invalid answer fails only its case", async () => {
    const side = await runSide(ask, "invalid", set);
    expect(side.cases.map((c) => c.verdict)).toEqual(["fail", "fail", "fail"]);
    expect(side.stoppedBecause).toBe(null);
  });
  it("compareSides ignores a candidate case the baseline never ran", () => {
    const r = compareSides(
      "s",
      { cases: [], stoppedBecause: null },
      { cases: [{ id: "a", hard: false, verdict: "fail" }], stoppedBecause: null },
    );
    expect(r.regressions).toEqual([]);
    expect(r.verdict).toBe("no_regression");
  });
});

describe("shadow replay service", () => {
  const calls: { route: string; system: string; correlationId: string }[] = [];
  const gateway = {
    call: async (i: {
      route: string;
      system: string;
      user: string;
      ctx: { correlationId: string };
    }) => {
      calls.push({ route: i.route, system: i.system, correlationId: i.ctx.correlationId });
      return { ok: true, data: { intent: i.user === "h" ? "safe" : "x" } };
    },
  };
  const task = { set: set as never, route: "r_main", maxOutputTokens: 100 };
  const svc = createShadowReplayService({
    gateway: gateway as never,
    tasks: (t) => (t === "t" ? task : undefined),
  });
  const req = {
    task: "t",
    shopId: "s",
    agentKind: "customer_chat" as const,
    agentId: "ag",
    baselineText: "BASE",
    candidateText: "CAND",
  };
  it("refuses a task without a set and a bad route name", async () => {
    expect(await svc.run({ ...req, task: "zzz" })).toEqual({
      ok: false,
      reason: "no_evaluation_set",
    });
    expect(await svc.run({ ...req, candidateRoute: "Bad Route" })).toEqual({
      ok: false,
      reason: "bad_route",
    });
    expect(calls.length).toBe(0);
  });
  it("asks the baseline on the task route and the candidate on its own route, tagged shadow_replay", async () => {
    const r = await svc.run({ ...req, candidateRoute: "r_other" });
    expect(r.ok).toBe(true);
    const base = calls.filter((c) => c.system === "BASE");
    const cand = calls.filter((c) => c.system === "CAND");
    expect(base.length).toBe(3);
    expect(cand.length).toBe(3);
    expect(base.every((c) => c.route === "r_main")).toBe(true);
    expect(cand.every((c) => c.route === "r_other")).toBe(true);
    expect(calls.every((c) => c.correlationId.startsWith("shadow_replay:"))).toBe(true);
  });
});
