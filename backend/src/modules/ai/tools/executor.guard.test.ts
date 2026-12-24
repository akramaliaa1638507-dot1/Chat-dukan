import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33A-2: plain text checks over the tool executor.
const executor = readFileSync(new URL("./executor.ts", import.meta.url), "utf8");
const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
const registry = readFileSync(new URL("./registry.ts", import.meta.url), "utf8");
const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");

describe("tool executor (phase 33A-2)", () => {
  it("has no way to the network, the environment, files or raw SQL", () => {
    expect(executor).not.toMatch(/\bfetch\(|process\.env|node:fs|\.query\(|child_process|\beval\(/);
  });
  it("decides access only through evaluateToolAccess and writes the audit row as the AI actor with the run id", () => {
    expect(executor).toContain("evaluateToolAccess(");
    expect(executor).toContain('actor: { type: "ai", id: req.agentId, agentRunId: req.runId }');
    expect(executor).not.toMatch(/actor: \{ type: "(user|system)"/);
  });
  it("the tool runs inside a savepoint, and the record and audit come after it, in the same transaction", () => {
    const run = executor.indexOf("await store.savepoint()");
    const release = executor.indexOf("await store.releaseSavepoint()");
    const executed = executor.indexOf('await record("executed", null)');
    expect(run).toBeGreaterThan(0);
    expect(release).toBeGreaterThan(run);
    expect(executed).toBeGreaterThan(release);
    expect(executor.match(/deps\.inTx\(/g)).toHaveLength(1);
  });
  it("checks the idempotency key before anything else and the run before the tool", () => {
    expect(executor.indexOf("store.findCall(")).toBeLessThan(executor.indexOf("store.loadRun("));
    expect(executor.indexOf("store.loadRun(")).toBeLessThan(executor.indexOf("deps.registry.get("));
    expect(executor.indexOf("deps.registry.get(")).toBeLessThan(
      executor.indexOf("tool.inputSchema.safeParse("),
    );
    expect(executor.indexOf("tool.inputSchema.safeParse(")).toBeLessThan(
      executor.indexOf("evaluateToolAccess({ registry: deps.registry, toolKey: tool.key"),
    );
    expect(
      executor.indexOf("evaluateToolAccess({ registry: deps.registry, toolKey: tool.key"),
    ).toBeLessThan(executor.indexOf("tool.execute("));
  });
  it("never stores the raw input or the tool's error text", () => {
    expect(executor).toContain("inputRedacted: redactToolInput(req.input)");
    expect(executor).toContain("inputHash: hashToolInput(req.input)");
    expect(executor).not.toMatch(/reason\s*=\s*e\.message|e instanceof Error \? e\.message/);
  });
  it("the real store runs as the agent transaction and only touches the run, tool call, agent, grant and switch tables", () => {
    expect(store).toContain("deps.tx.inAgentTx(");
    expect(store).not.toMatch(/inUserTx|inShopTx|inJobTx/);
    const tables = [...store.matchAll(/(?:from|into|update) public\.([a-z_]+)/g)].map((m) => m[1]);
    expect([...new Set(tables)].sort()).toEqual([
      "ai_agent_runs",
      "ai_agents",
      "ai_tool_calls",
      "ai_tool_grants",
    ]);
    expect(store).not.toMatch(/\bdelete\b/i);
  });
  it("the real registry is still empty, and the worker uses the executor only inside the agent.run registration", () => {
    expect(registry).toMatch(/export const toolRegistry = new ToolRegistry\(\);/);
    expect(registry).not.toMatch(/toolRegistry\.register\(/);
    expect(worker.match(/createPgToolExecutor\(/g)).toHaveLength(1);
    expect(worker).not.toMatch(/createToolExecutor\(/);
    expect(worker).toMatch(
      /AGENT_RUN_EVENT_TYPE[^\n]*pgAgentRunHandler\(\{ executor: createPgToolExecutor\(/,
    );
  });
});
