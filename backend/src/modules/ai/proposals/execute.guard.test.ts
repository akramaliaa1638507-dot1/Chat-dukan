import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33C-3b-1: plain text checks over the execution of approved proposals. They fail when a rule of docs/05 section 7.2c is loosened.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (rel: string): string => strip(readFileSync(new URL(rel, import.meta.url), "utf8"));
const execute = read("./execute.ts");
const repo = read("./exec-repo.ts");
const handler = read("./handler.ts");
const worker = read("../../../worker.ts");
const importsOf = (src: string): string[] =>
  [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] as string);

describe("execution of approved proposals (33C-3b-1)", () => {
  it("never calls a model, a gateway or a provider", () => {
    for (const file of [execute, repo, handler])
      for (const m of importsOf(file))
        expect(m).not.toMatch(/gateway|provider|whatsapp|conversations|customers/);
  });
  it("only a proposal that is approved goes on, and executing is written before the tool runs", () => {
    expect(execute).toContain('row.status !== "approved"');
    expect(execute.indexOf('move(shopId, proposalId, "executing"')).toBeGreaterThan(-1);
    expect(execute.indexOf('move(shopId, proposalId, "executing"')).toBeLessThan(
      execute.indexOf("tool.execute("),
    );
    expect(execute).toContain('row.status !== "executing"');
  });
  it("the tool runs once, after the checks, with the proposal key, in a savepoint, and its effect is undone on failure", () => {
    expect(execute.match(/tool\.execute\(/g)).toHaveLength(1);
    expect(execute).toContain("effectKey: `proposal:${proposalId}`");
    expect(execute.indexOf("port.savepoint()")).toBeLessThan(execute.indexOf("tool.execute("));
    expect(execute.indexOf("port.rollbackToSavepoint()")).toBeGreaterThan(
      execute.indexOf("tool.execute("),
    );
  });
  it("re-validates the tool, the input, the approver and the agent with the same access rule as a call", () => {
    for (const w of [
      "proposableToolProblem(tool)",
      "tool.inputSchema.safeParse(row.input)",
      "proposalInputValueProblem(parsed.data)",
      "port.memberPermissions(",
      '"ai.approve"',
      "evaluateToolAccess(",
      'principal: { kind: "human", permissions }',
    ])
      expect(execute).toContain(w);
    expect(execute.indexOf("evaluateToolAccess(")).toBeLessThan(
      execute.indexOf('move(shopId, proposalId, "executing"'),
    );
  });
  it("every transaction is one as the agent, in the shop of the leased row", () => {
    expect(execute.match(/inAgentTx\(shopId/g)).toHaveLength(2);
    expect(execute).not.toContain("inJobTx");
    expect(handler).toContain("shopId: ctx.shopId");
    expect(handler).not.toMatch(/payload\W+shopId/);
  });
  it("the state writes touch only the state and its reason, and the audit row names the agent run and the approver but no input", () => {
    expect(repo).toContain("set status = $3, status_reason = $4 where shop_id = $1 and id = $2");
    expect(repo).toContain("approvedBy");
    expect(repo.slice(repo.indexOf("async audit"))).not.toContain("input");
    expect(repo.match(/insert into|delete from/gi)).toBeNull();
  });
  it("the worker registers the event as AI work, so the emergency switch holds it back", () => {
    expect(worker).toContain("eventType: PROPOSAL_APPROVED_EVENT, ai: true");
    expect(worker).toContain(
      "createProposalExecuteHandler({ tx, disabledScopes: config.AI_DISABLED_SCOPES })",
    );
  });
});
