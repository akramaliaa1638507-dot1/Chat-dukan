import { readFileSync } from "node:fs";
import { AGENT_KINDS, AGENT_STATUSES, FORBIDDEN_TOOL_KEYS, PERMISSIONS, PLATFORM_PERMISSIONS } from "@chatdukan/shared";
import { describe, expect, it } from "vitest";

// Text checks on migration 6 (no database needed): they keep the SQL and the TypeScript vocabulary in step and
// fail if someone loosens a protection. The behavior itself is tested by supabase/tests/ai_governance.sql.
const sql = readFileSync(new URL("../../../../supabase/migrations/20261102120000_ai_governance.sql", import.meta.url), "utf8");
const AI_TABLES = ["public.ai_agents", "public.ai_tool_grants", "public.ai_budgets", "public.ai_kill_switches"];

function listIn(re: RegExp): string[][] {
  return [...sql.matchAll(re)].map((m) => [...(m[1] ?? "").matchAll(/'([^']+)'/g)].map((x) => x[1] as string));
}

describe("migration 6 and the shared vocabulary", () => {
  it("the newest agent kind lists in SQL (migration 68) equal AGENT_KINDS", () => {
    const latest = readFileSync(new URL("../../../../supabase/migrations/20261231120000_logistics_agent_kind.sql", import.meta.url), "utf8");
    const lists = [...latest.matchAll(/(?:in \(|array\[)('customer_chat'[^)\]]*)[)\]]/g)].map((m) =>
      [...(m[1] ?? "").matchAll(/'([^']+)'/g)].map((x) => x[1] as string),
    );
    // 6 table columns, ai_routes.allowed_kinds and 2 functions
    expect(lists).toHaveLength(9);
    for (const l of lists) expect([...l].sort()).toEqual([...AGENT_KINDS].sort());
  });
  it("the agent status list equals AGENT_STATUSES", () => {
    const [l] = listIn(/status text not null default 'disabled' check \(status in \(([^)]*)\)\)/g);
    expect([...(l ?? [])].sort()).toEqual([...AGENT_STATUSES].sort());
  });
  it("autonomy level is limited to 0 to 3", () => {
    expect(sql).toContain("autonomy_level smallint not null default 1 check (autonomy_level between 0 and 3)");
  });
  it("only the shop permissions ai.use and ai.approve are inserted, and no platform permission is", () => {
    expect(PERMISSIONS).toContain("ai.use");
    expect(PERMISSIONS).toContain("ai.approve");
    for (const k of PLATFORM_PERMISSIONS) expect(sql).not.toContain(`'${k}'`);
    expect(sql).toMatch(/\('ai\.use', [^)]*\),\s*\('ai\.approve', [^)]*\);/);
  });
  it("no forbidden tool key appears as data in the migration", () => {
    for (const k of FORBIDDEN_TOOL_KEYS) expect(sql).not.toContain(`'${k}'`);
  });
});

describe("protections that must not be loosened", () => {
  it("every AI table has row level security, no grant to clients, no delete and no truncate for any role", () => {
    for (const t of AI_TABLES) expect(sql, t).toContain(`alter table ${t} enable row level security`);
    expect(sql).not.toMatch(/grant [^;]*\b(anon|authenticated)\b/);
    expect(sql).not.toMatch(/grant [^;]*\b(delete|truncate)\b[^;]*on (public|private)\./i);
  });
  it("every AI table and admin_users has a guard trigger on insert and update", () => {
    for (const t of [...AI_TABLES, "private.admin_users"]) {
      expect(sql, t).toMatch(new RegExp(`create trigger \\w+ before insert or update on ${t.replace(".", "\\.")}\\s+for each row execute function private\\.(require_human_actor|ai_\\w+_guard)\\(\\)`));
    }
  });
  it("the guards accept 'user' for changes and refuse everything else by default", () => {
    expect(sql).toContain("private.current_actor_type() <> 'user'");
    expect(sql).toContain("create or replace function private.current_actor_type()");
    expect(sql).toContain("coalesce(nullif(current_setting('app.actor_type', true), ''), 'none')");
  });
  it("a job may only switch off: agents (paused or disabled, level unchanged) and kill switches (blocked)", () => {
    expect(sql).toContain("v_actor = 'system' and tg_op = 'UPDATE' and new.status in ('paused', 'disabled') and new.autonomy_level = old.autonomy_level");
    expect(sql).toContain("v_actor = 'system' and new.state = 'blocked'");
  });
  it("the backend roles cannot change autonomy level through the job role, nor create grants or budgets", () => {
    expect(sql).toContain("grant update (status, config_version) on public.ai_agents to app_worker;");
    expect(sql).toContain("grant select on public.ai_tool_grants to app_worker;");
    expect(sql).toContain("grant select on public.ai_budgets to app_worker;");
  });
  it("every row policy pins the shop scope and the transaction's shop", () => {
    for (const t of AI_TABLES) {
      const m = new RegExp(`create policy \\w+ on ${t.replace(".", "\\.")} for all to app_api, app_worker\\s+using \\(scope_type = 'shop' and shop_id = private\\.current_shop_id\\(\\)\\)\\s+with check \\(scope_type = 'shop' and shop_id = private\\.current_shop_id\\(\\)\\)`).exec(sql);
      expect(m, t).not.toBeNull();
    }
  });
  it("app_platform_ai is created without login, inheritance or RLS bypass and gets no table grant and no usage on private", () => {
    expect(sql).toContain("create role app_platform_ai nologin noinherit nobypassrls");
    expect(sql).toContain("grant usage on schema platform_ops, platform_agg to app_platform_ai;");
    expect(sql).not.toMatch(/grant [^;]*on (public|private)\.[^;]*to [^;]*app_platform_ai/);
    expect(sql).not.toMatch(/grant usage on schema (public|private)[^;]*app_platform_ai/);
  });
  it("admin_users is closed to every backend role", () => {
    expect(sql).toContain("revoke all on private.admin_users from public, anon, authenticated, app_api, app_worker, app_platform_ai;");
    expect(sql).not.toMatch(/grant [^;]*on private\.admin_users/);
  });
  it("the block function is security definer, empty search path, fails closed, and is not callable by clients", () => {
    const fn = sql.slice(sql.indexOf("create function private.ai_is_blocked"));
    expect(fn).toMatch(/security definer\s+set search_path = ''/);
    expect(fn).toContain("p_shop is distinct from private.current_shop_id() then true");
    expect(fn).toContain("not in ('customer_chat', 'merchant_assistant', 'company_assistant') then true");
    expect(fn).toContain("revoke all on function private.ai_is_blocked(uuid, text, text) from public;");
    expect(fn).toContain("to app_api, app_worker;");
  });
  it("the platform agent is seeded before the guards exist, switched off and read-only", () => {
    const seed = sql.indexOf("values ('platform', null, 'company_assistant', 'disabled', 0)");
    expect(seed).toBeGreaterThan(-1);
    expect(seed).toBeLessThan(sql.indexOf("create trigger ai_agents_guard"));
  });
});
