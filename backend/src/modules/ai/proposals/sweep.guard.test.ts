import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 33C-3b-2: plain text checks over the sweep and migration 37. They fail when a rule of docs/05 section 7.2d is loosened by accident.
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (rel: string): string => strip(readFileSync(new URL(rel, import.meta.url), "utf8"));
const sweep = read("./sweep.ts");
const repo = read("./sweep-repo.ts");
const maintenance = read("../../../jobs/maintenance.ts");
const worker = read("../../../worker.ts");
const sql = readFileSync(
  new URL(
    "../../../../../supabase/migrations/20261203130000_ai_proposal_sweep.sql",
    import.meta.url,
  ),
  "utf8",
);
const importsOf = (src: string): string[] =>
  [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] as string);

describe("proposal sweep (33C-3b-2)", () => {
  it("never runs a tool, never calls a model, a gateway or a provider", () => {
    for (const file of [sweep, repo]) {
      expect(file).not.toMatch(/\.execute\(/);
      expect(file).not.toMatch(/evaluateToolAccess|toolRegistry/);
      for (const m of importsOf(file))
        expect(m).not.toMatch(/gateway|provider|whatsapp|conversations|customers|tools\//);
    }
  });
  it("only writes the two end states the database allows the backend, and never an approval or an execution", () => {
    expect(sweep).toContain('"expired" | "failed"');
    expect(repo).not.toMatch(
      /'approved'\s*,|status = 'executed'|'executing' where|set status = 'executing'/,
    );
    expect(repo.match(/update public\./g)).toHaveLength(1);
    expect(repo).toContain(
      "set status = $4, status_reason = $5 where shop_id = $1 and id = $2 and status = $3",
    );
    expect(repo).not.toMatch(/insert into|delete from/i);
  });
  it("takes rows with skip locked, so a transaction that still holds a proposal is never touched", () => {
    expect(repo).toContain("for update skip locked");
  });
  it("the audit row is the system's and carries no input", () => {
    expect(repo.slice(repo.indexOf("async audit"))).toContain('type: "system"');
    expect(repo.slice(repo.indexOf("async audit"))).not.toContain("input");
    expect(repo.slice(0, repo.indexOf("async lockStale"))).not.toMatch(/\binput\b/i);
  });
  it("the task works shop by shop in jobs of the system, and the list of shops comes from one narrow function", () => {
    const body = maintenance.slice(
      maintenance.indexOf("const proposalSweep"),
      maintenance.indexOf("return {\n    [QUEUE.proposalSweep]"),
    );
    expect(body).toContain("tx.inJobTx(null,");
    expect(body).toContain("tx.inJobTx(shopId,");
    expect(body).not.toContain("inAgentTx");
    expect(repo).toContain("private.shops_with_stale_proposals($1, $2)");
  });
  it("the worker wires it", () => {
    expect(worker).toContain(
      "proposals: { shopsWithStale: pgShopsWithStaleProposals, portFor: pgSweepPort }",
    );
  });
});

describe("migration 37 (33C-3b-2)", () => {
  it("the clock is set by a trigger only when the state changes", () => {
    expect(sql).toContain("add column state_changed_at timestamptz not null default now()");
    expect(sql).toContain("if new.status is distinct from old.status then");
    expect(sql).toContain("new.state_changed_at := now();");
  });
  it("the list of shops is a security definer function that answers shop ids, for the worker only, with a 5 minute floor", () => {
    expect(sql).toContain("returns table (shop_id uuid)");
    expect(sql).toContain("security definer");
    expect(sql).toContain(
      "revoke all on function private.shops_with_stale_proposals(integer, integer) from public;",
    );
    expect(sql).toContain(
      "grant execute on function private.shops_with_stale_proposals(integer, integer) to app_worker;",
    );
    expect(sql).not.toMatch(/grant execute[^;]*shops_with_stale_proposals[^;]*app_api/);
    expect(sql).toContain("p_lost_minutes < 5");
  });
  it("does not touch the transition table, the grants or the policies of migration 36", () => {
    expect(sql).not.toMatch(/\bgrant (select|update|insert|delete)\b/i);
    expect(sql).not.toMatch(/create policy|alter policy|drop policy/i);
    expect(sql).not.toMatch(/ai_action_proposals_update_guard/);
  });
  it("the executing limit in the database function and in the code is the same 15 minutes", () => {
    expect(sql).toContain("p_lost_minutes integer default 15");
    expect(readFileSync(new URL("./sweep.ts", import.meta.url), "utf8")).toContain(
      "EXECUTING_LOST_MINUTES = 15",
    );
  });
});
