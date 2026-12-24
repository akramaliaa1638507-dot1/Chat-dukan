import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33C-3a: plain text checks over the proposals API. They fail when a rule of docs/05 section 7.2b is loosened by accident.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (rel: string): string => strip(readFileSync(new URL(rel, import.meta.url), "utf8"));
const service = read("./api-service.ts");
const repo = read("./api-repo.ts");
const route = read("../../../routes/ai-proposals.ts");
const importsOf = (src: string): string[] =>
  [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] as string);

describe("proposals API (33C-3a)", () => {
  it("reading needs ai.use and each of the three decisions needs ai.approve", () => {
    expect(route.match(/router\.get\([^]*?requireShop\(identity, "ai\.use"\)/g)).toHaveLength(2);
    for (const d of ["approve", "reject", "cancel"])
      expect(route).toContain(
        `router.post("/:proposalId/${d}", requireShop(identity, "ai.approve")`,
      );
    expect(route).not.toContain("ai.manage");
  });
  it("the shop and the person come from the membership, never from the body or the query", () => {
    expect(route).not.toMatch(/req\.body\??\.?\w*(shop|user)/i);
    expect(route).toContain("getAuth(req).userId");
    expect(route).toContain("decideProposalRequestSchema");
    expect(route).toContain("proposalListQuerySchema");
  });
  it("the service and the repo never run a tool, call the model or touch another table than the proposals", () => {
    for (const file of [service, repo]) {
      expect(file).not.toMatch(/\.execute\(/);
      for (const m of importsOf(file))
        expect(m).not.toMatch(/gateway|provider|runtime|whatsapp|conversations|customers/);
    }
    expect(repo.match(/public\.[a-z_]+/g)?.every((t) => t === "public.ai_action_proposals")).toBe(
      true,
    );
  });
  it("a decision writes only the state, the person and the time, and only from proposed", () => {
    const update = repo.slice(repo.indexOf("update public.ai_action_proposals"));
    const setClause = update.slice(0, update.indexOf("where"));
    expect(setClause).toContain("set status = $3, decided_by = $4, decided_at = now()");
    for (const c of ["input", "summary", "evidence", "tool_key", "expires_at", "executed_at"])
      expect(setClause).not.toContain(c);
    expect(update).toContain("status = 'proposed'");
    expect(repo).toContain("for update");
  });
  it("approving checks the tool's own permission BEFORE it writes, and the audit row has no input", () => {
    const body = service.slice(service.indexOf("decide: (userId"));
    expect(body.indexOf("tool.requiredPermission")).toBeGreaterThan(-1);
    expect(body.indexOf("tool.requiredPermission")).toBeLessThan(body.indexOf("repo.decide("));
    expect(body.indexOf("repo.decide(")).toBeLessThan(body.indexOf("writeAudit("));
    const audit = body.slice(body.indexOf("writeAudit("));
    expect(audit).not.toContain("input");
  });
  it("one shop transaction by the verified user for every call", () => {
    expect(service).toContain("tx.inShopTx(userId, shop.id, fn)");
    expect(service).not.toContain("inJobTx");
    expect(service).not.toContain("inAgentTx");
  });
});
