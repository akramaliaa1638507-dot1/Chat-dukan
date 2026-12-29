import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 96: text checks over the admin module and migration 44. They fail when the admin path reaches a table, takes a person or a shop from the
// request, or when a database function loses its role check or can be called by a role other than the API.
const dir = new URL("./", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
// Later admin parts live in their own files. Each is named here on purpose: a new file that runs SQL must be added and pass the test below.
const LATER = ["ai-controls.ts", "ai-setup.ts", "health.ts", "health-alert.ts", "jobs.ts", "shops.ts"];
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (f: string): string => strip(readFileSync(new URL(f, dir), "utf8"));
const sql = strip(readFileSync(new URL("../../../../supabase/migrations/20261205150000_platform_admin_api.sql", import.meta.url), "utf8").replace(/^\s*--.*$/gm, ""));
const fn = (name: string): string => (sql.match(new RegExp(`create function private\\.${name}[\\s\\S]*?\\n\\$\\$;`)) ?? [""])[0];

describe("platform admin: the module", () => {
  it("only repo.ts runs SQL, only inUserTx, and only the functions of migration 44", () => {
    for (const f of files.filter((x) => x !== "repo.ts" && !LATER.includes(x))) expect(read(f), f).not.toMatch(/\.query\(|inJobTx|inShopTx|inAgentTx|db\/pool/);
    const r = read("repo.ts");
    expect(r).not.toMatch(/inJobTx|inShopTx|inAgentTx/);
    expect([...new Set([...r.matchAll(/private\.([a-z_]+)\(/g)].map((m) => m[1]))].sort()).toEqual(["admin_correct_platform_cost", "admin_enter_platform_cost", "admin_get_platform_report", "admin_list_platform_costs", "admin_list_platform_reports", "platform_admin_role"]);
    expect(r).not.toMatch(/\b(insert into|update public|delete from|public\.platform_|private\.admin_users)/i);
  });
  it("the later files call only private functions, and only the health alert job runs without a person", () => {
    for (const f of LATER) {
      const s = read(f);
      const statements = [...s.matchAll(/\.query(?:<[^(]*>)?\(\s*["`]([^"`]*)["`]/g)].map((m) => m[1] as string);
      expect(statements.length, f).toBeGreaterThan(0);
      for (const sql of statements) expect(sql, f).toMatch(/^select [^;]*private\.[a-z_]+\(/);
      expect(s, f).not.toMatch(/inShopTx|inAgentTx/);
      if (f !== "health-alert.ts") expect(s, f).not.toMatch(/inJobTx/);
    }
  });
  it("the person is never a field of an input, and no shop appears", () => {
    expect(read("schemas.ts")).not.toMatch(/userId|user_id|enteredBy|shopId/);
    for (const f of files) expect(read(f), f).not.toMatch(/shopId|inShopTx/);
  });
  it("the service does not log, read the environment or send anything", () => {
    for (const f of files) expect(read(f), f).not.toMatch(/console\.|logger|process\.env|fetch\(/);
  });
});

describe("migration 44: platform admin API", () => {
  it("the role lookup needs a person, an active row and MFA, and answers null otherwise", () => {
    const f = fn("platform_admin_role");
    expect(f).toContain("security definer");
    expect(f).toContain("set search_path = ''");
    expect(f).toContain("if private.current_actor_type() <> 'user' then");
    expect(f).toContain("a.status = 'active' and a.mfa_enrolled");
  });
  it("every data function begins with the role check, with the roles the owner chose", () => {
    for (const name of ["admin_list_platform_reports", "admin_get_platform_report"]) expect(fn(name), name).toContain("perform private.platform_admin_require(array['finance', 'engineer', 'super_admin']);");
    for (const name of ["admin_list_platform_costs", "admin_enter_platform_cost", "admin_correct_platform_cost"]) expect(fn(name), name).toContain("perform private.platform_admin_require(array['finance', 'super_admin']);");
    for (const name of ["admin_list_platform_reports", "admin_get_platform_report", "admin_list_platform_costs", "admin_enter_platform_cost", "admin_correct_platform_cost"]) {
      const f = fn(name);
      expect(f.indexOf("platform_admin_require"), name).toBeGreaterThan(-1);
      expect(f.indexOf("platform_admin_require"), name).toBeLessThan(f.search(/\b(return query|insert into|select c\.superseded_by)/));
      expect(f).toContain("security definer");
      expect(f).toContain("set search_path = ''");
    }
  });
  it("the person who enters a cost is the signed-in person, never an argument", () => {
    for (const name of ["admin_enter_platform_cost", "admin_correct_platform_cost"]) {
      const f = fn(name);
      expect(f).toContain("nullif(current_setting('app.user_id', true), '')::uuid");
      expect(f).not.toMatch(/p_entered|p_user/);
    }
  });
  it("nothing is deleted; a correction adds a row and marks the old one once, after locking it", () => {
    expect(sql).not.toMatch(/\bdelete\b|\btruncate\b/i);
    const f = fn("admin_correct_platform_cost");
    expect(f).toContain("for update");
    expect(f).toContain("raise exception 'this entry was already corrected; correct the newer one' using errcode = 'CD072'");
    expect(f.indexOf("insert into")).toBeLessThan(f.indexOf("update public.platform_cost_entries set superseded_by = v_new where id = p_old"));
  });
  it("the helper is granted to nobody; the six others to app_api only; no table, view, policy or trigger is created", () => {
    expect(sql).toMatch(/revoke all on function private\.platform_admin_role\(\), private\.platform_admin_require\(text\[\]\)/);
    expect((sql.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(sql).toMatch(/grant execute on function private\.platform_admin_role\(\)[\s\S]*? to app_api;/);
    expect(sql.match(/grant execute on function[\s\S]*?to app_api;/)![0]).not.toContain("platform_admin_require");
    expect(sql).not.toMatch(/grant (select|insert|update|delete)\b|to app_worker|create (table|view|policy|trigger|role|schema)|create or replace|alter table/i);
    expect((sql.match(/create function /g) ?? []).length).toBe(7);
  });
});
