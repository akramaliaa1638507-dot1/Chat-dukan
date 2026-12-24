import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33A-3a: plain text checks over the loop.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const loop = strip(readFileSync(new URL("./loop.ts", import.meta.url), "utf8"));
const types = strip(readFileSync(new URL("./types.ts", import.meta.url), "utf8"));
const bounds = strip(readFileSync(new URL("./bounds.ts", import.meta.url), "utf8"));
const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");

describe("bounded loop (phase 33A-3a)", () => {
  it("has no way to the network, the environment, the database, a job queue or a clock of its own", () => {
    for (const src of [loop, bounds])
      expect(src).not.toMatch(
        /\bfetch\(|process\.env|node:fs|\.query\(|child_process|\beval\(|Date\.now|new Date\(|pg-boss|boss\.send|enqueue/,
      );
    expect(loop).toContain("clock.now()");
    expect(loop).not.toMatch(/from "\.\.\/\.\.\/\.\.\/db|from "pg"|gateway/);
  });
  it("cannot start another run: no import of anything that creates runs or jobs", () => {
    expect(loop).not.toMatch(/ai_agent_runs|insert into|startRun|createRun/);
    expect(types).not.toMatch(/spawn|delegate|startRun|enqueue/i);
  });
  it("checks wall time, the stop check, steps, cost and tokens before each model call, in this order", () => {
    const a = loop.indexOf("max_wall_time");
    const b = loop.indexOf("input.checkStop");
    const c = loop.indexOf("c.steps >= bounds.maxSteps");
    const d = loop.indexOf("const spent = overBudget()");
    const e = loop.indexOf("model.next(");
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(c).toBeLessThan(d);
    expect(d).toBeLessThan(e);
  });
  it("checks the budget again after the model answered and before any tool runs", () => {
    expect(loop.indexOf("const afterModel = overBudget()")).toBeLessThan(
      loop.indexOf("executor.call("),
    );
    expect(loop.indexOf("const afterModel = overBudget()")).toBeGreaterThan(
      loop.indexOf("model.next("),
    );
  });
  it("hands tool results back only through toolResultForModel", () => {
    expect(loop).toContain("toolResultForModel(outcome)");
    expect(loop.match(/role: "tool"/g)).toHaveLength(2);
  });
  it("only the agent.run handler starts the loop, and the worker never calls it directly", () => {
    const handler = readFileSync(new URL("./handler.ts", import.meta.url), "utf8");
    expect(handler).toContain("await runAgentLoop({");
    expect(worker).not.toMatch(/runAgentLoop/);
  });
});
