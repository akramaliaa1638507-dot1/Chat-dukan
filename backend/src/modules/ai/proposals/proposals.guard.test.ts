import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33C-2: plain text checks over the proposal service and its wiring. They fail when a rule of docs/05 section 7.2 is loosened by accident.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (rel: string): string => strip(readFileSync(new URL(rel, import.meta.url), "utf8"));
const service = read("./service.ts");
const repo = read("./repo.ts");
const rules = read("./rules.ts");
const executor = read("../tools/executor.ts");
const store = read("../tools/store.ts");
const registry = read("../tools/registry.ts");
const importsOf = (src: string): string[] =>
  [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] as string);

describe("proposal service (33C-2)", () => {
  it("is pure plus a port: no gateway, no model, no provider, no executor of a tool, no database module", () => {
    for (const file of [service, rules]) {
      for (const m of importsOf(file))
        expect(m).not.toMatch(
          /gateway|provider|pg|db\/pool|runtime|whatsapp|conversations|customers/,
        );
    }
    expect(service).not.toMatch(/\.execute\(/);
    expect(repo).not.toMatch(/\.execute\(/);
  });
  it("the summary is written by the tool's own summarize from the validated input, never taken from the call", () => {
    expect(rules).toContain("tool.summarize(input)");
    expect(service).toContain("buildProposalSummary(call.tool, input)");
    expect(service).not.toMatch(/summary:\s*call\./);
  });
  it("asks the pure questions BEFORE it locks or reads the database", () => {
    const body = service.slice(service.indexOf("export async function createProposal"));
    const pure = body.indexOf("proposableToolProblem");
    const value = body.indexOf("proposalInputValueProblem");
    const summary = body.indexOf("buildProposalSummary");
    const lock = body.indexOf("port.lockShop");
    expect(pure).toBeGreaterThan(-1);
    expect(pure).toBeLessThan(value);
    expect(value).toBeLessThan(summary);
    expect(summary).toBeLessThan(lock);
    expect(lock).toBeLessThan(body.indexOf("port.countOpen"));
    expect(lock).toBeLessThan(body.indexOf("port.hasOpenTwin"));
  });
  it("the insert names no state, decision or time column: a proposal starts proposed and undecided by the table's own defaults", () => {
    const insert = repo.slice(repo.indexOf("insert into public.ai_action_proposals"));
    const columns = insert.slice(0, insert.indexOf("values"));
    for (const c of ["status", "status_reason", "decided_by", "decided_at", "executed_at"])
      expect(columns).not.toContain(c);
  });
  it("only one table is written, and never updated or deleted from this module", () => {
    expect(repo).not.toMatch(/\bupdate\s+public\./i);
    expect(repo).not.toMatch(/\bdelete\s+from\b/i);
    expect(repo.match(/insert into public\.[a-z_]+/g)).toEqual([
      "insert into public.ai_action_proposals",
    ]);
  });
  it("no free text goes in: the value check allows only ids and short lower case tokens", () => {
    expect(rules).toContain("const UUID =");
    expect(rules).toContain("const ENUM_TOKEN =");
    expect(rules).toContain("free text is not allowed");
  });
});

describe("wiring (33C-2)", () => {
  it("the executor reaches proposals only through the `propose` port and refuses when there is none", () => {
    expect(executor).toContain('if (!deps.propose) return refuse("proposals_not_available")');
    expect(executor).toContain("if (!made.ok) return refuse(made.reason)");
    for (const m of importsOf(executor)) expect(m).not.toMatch(/proposals\/(repo|index)/);
  });
  it("the proposal is made AFTER access was decided, and the tool is not run for it", () => {
    const at = executor.indexOf('access.mode === "propose"');
    expect(
      executor.indexOf("evaluateToolAccess({ registry: deps.registry, toolKey: tool.key"),
    ).toBeLessThan(at);
    const branch = executor.slice(at, executor.indexOf("await store.savepoint()"));
    expect(branch).not.toContain("tool.execute(");
  });
  it("the real executor passes a propose port built on the transaction of the call", () => {
    expect(store).toContain("createProposal(pgProposalPort(store.q)");
  });
  it("the registry refuses a sensitive tool with no summarize, free text, a money key or permission, or a platform scope", () => {
    for (const w of [
      "proposableToolProblem(tool)",
      'typeof tool.summarize !== "function"',
      "proposalInputShapeProblem(tool.inputSchema)",
      "only a sensitive tool has a summarize function",
    ])
      expect(registry).toContain(w);
  });
});
