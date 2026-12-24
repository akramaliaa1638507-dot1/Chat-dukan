import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33A-3b-1: plain text checks over the agent.run handler and its registration.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const handler = strip(readFileSync(new URL("./handler.ts", import.meta.url), "utf8"));
const store = strip(readFileSync(new URL("./run-store.ts", import.meta.url), "utf8"));
const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");

describe("agent.run handler (phase 33A-3b-1)", () => {
  it("has no way to the network, the environment, raw SQL or a job queue; it cannot start another run", () => {
    expect(handler).not.toMatch(
      /\bfetch\(|process\.env|node:fs|\.query\(|child_process|\beval\(|outbox|enqueue|pg-boss/,
    );
    expect(handler).not.toMatch(/insert into|createRun|startRun/);
  });
  it("the store only touches the run, tool call, agent and budget tables, never inserts or deletes", () => {
    const tables = [...store.matchAll(/(?:from|into|update|join) public\.([a-z_]+)/g)].map(
      (m) => m[1],
    );
    expect([...new Set(tables)].sort()).toEqual([
      "ai_agent_runs",
      "ai_agents",
      "ai_budgets",
      "ai_tool_calls",
    ]);
    expect(store).not.toMatch(/\binsert\b|\bdelete\b/i);
  });
  it("the closing update and onFinished share one transaction", () => {
    expect(handler).toMatch(
      /await deps\.store\.finish\(q, run\.id, result\);\s*if \(deps\.onFinished\) await deps\.onFinished\(q, run, result, ctx\);/,
    );
  });
  it("closes the run on the last try and on a permanent error, so a thread is never blocked for good", () => {
    expect(handler).toContain("ctx.event.attempts >= AGENT_RUN_MAX_ATTEMPTS");
    expect(handler).toContain('"attempts_exhausted"');
    expect(handler).toContain("ctx.signal.aborted");
  });
  it("is registered on its own queue, as AI work, with the same retry limit as the handler", () => {
    expect(worker).toMatch(
      /eventType: AGENT_RUN_EVENT_TYPE, queue: QUEUE\.agentRun, ai: true, retry: \{ maxAttempts: AGENT_RUN_MAX_ATTEMPTS,/,
    );
    expect(worker).toContain("pgAgentRunHandler(");
  });
  it("the model is the gateway when one is given; the customer chat parts come in as one object, never as a model or a prompt of the worker", () => {
    const pg = strip(readFileSync(new URL("./pg.ts", import.meta.url), "utf8"));
    expect(pg).toContain(
      "deps.prepare ?? (deps.customerChat || deps.merchantAssistant ? prepare : async () => null)",
    );
    expect(pg).toContain("createCustomerPrepare(deps.customerChat)");
    expect(pg).toContain(
      "createMerchantPrepare({ assistant: deps.merchantAssistant.store, ...(deps.merchantAssistant.context ? { context: deps.merchantAssistant.context } : {}), ...(deps.merchantAssistant.memory ? { memory: deps.merchantAssistant.memory } : {}) })",
    );
    expect(pg).toContain(": () => null)");
    const reg = worker.split("\n").find((l) => l.includes("pgAgentRunHandler(")) ?? "";
    expect(reg).toContain("gateway: aiGateway");
    expect(reg).not.toMatch(/\bmodel:|\bprepare:/);
  });
});
