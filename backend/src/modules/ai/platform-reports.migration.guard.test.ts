import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 89 (old name 33D-1): text checks over migration 39 (platform cost entries and stored Company AI reports). They fail when somebody opens
// the two tables to a backend role, lets a shop, the API or the AI write a cost, or lets a stored report be edited after the fact.
const sql = readFileSync(
  new URL(
    "../../../../supabase/migrations/20261204120000_platform_reports_costs.sql",
    import.meta.url,
  ),
  "utf8",
);
const code = sql.replace(/^\s*--.*$/gm, "");

describe("migration 39: platform cost entries and reports", () => {
  it("both tables are platform tables: no shop column, row security on, no grant to anybody", () => {
    for (const t of ["platform_cost_entries", "platform_reports"]) {
      const body = code.slice(
        code.indexOf(`create table public.${t}`),
        code.indexOf(");", code.indexOf(`create table public.${t}`)),
      );
      expect(body, t).not.toContain("shop_id");
      expect(code).toContain(`alter table public.${t} enable row level security;`);
    }
    expect(code).toContain(
      "revoke all on public.platform_cost_entries, public.platform_reports from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(code).not.toMatch(/\bgrant (select|insert|update|delete)\b/i);
    expect(code).not.toMatch(/create policy/i);
  });
  it("a cost entry is a person's: fail closed on the actor, named person, never changed, never deleted", () => {
    expect(code).toContain("if private.current_actor_type() <> 'user' then");
    expect(code).toContain("nullif(current_setting('app.user_id', true), '')::uuid");
    expect(code).toContain("if tg_op in ('DELETE', 'TRUNCATE') then");
    expect(code).toContain("a cost entry can not be changed: correct it with a new entry");
    expect(code).toContain("create trigger platform_cost_entries_no_truncate before truncate");
  });
  it("no agent tool or backend role can write a cost entry: there is no function for it and nothing is granted", () => {
    expect(code).not.toMatch(
      /create function private\.(add|create|store|insert|correct)_[a-z_]*cost/i,
    );
    expect(code).not.toMatch(/grant execute on function[^;]*cost/i);
  });
  it("reports: the figures never change, the narrative and the delivery are set once, 12 months of retention", () => {
    expect(code).toContain("the figures of a report never change");
    expect(code).toContain("the narrative and the delivery of a report are set once");
    expect(code).toContain("old.created_at >= now() - interval '12 months'");
    expect(code).toContain(
      "constraint platform_reports_once_per_period unique (kind, period_start, period_end)",
    );
    expect(code).toContain(
      "constraint platform_reports_checked_needs_narrative check (not narrative_checked or narrative is not null)",
    );
    expect(code).toContain("pg_column_size(tables) <= 262144");
  });
  it("only the platform Company AI agent may be named as the author of a report", () => {
    expect(code).toContain("a.scope_type = 'platform' and a.kind = 'company_assistant'");
  });
  it("the report job writes through exactly three functions: security definer, empty search path, the system only, granted to the worker only", () => {
    const defs =
      code.match(/create function private\.(store|finish|mark)_platform_report[\s\S]*?\n\$\$;/g) ??
      [];
    expect(defs).toHaveLength(3);
    for (const d of defs) {
      expect(d, d.slice(0, 70)).toContain("security definer");
      expect(d, d.slice(0, 70)).toContain("set search_path = ''");
      expect(d, d.slice(0, 70)).toContain("if private.current_actor_type() <> 'system' then");
    }
    expect((code.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(code).toMatch(
      /grant execute on function private\.store_platform_report\([^)]*\), private\.finish_platform_report\([^)]*\), private\.mark_platform_report_delivered\([^)]*\) to app_worker;/,
    );
    expect(code).not.toMatch(/to [^;]*(app_api|app_platform_ai|authenticated|anon)/);
  });
  it("does not create the views, the role rights or the data of later phases", () => {
    expect(code).not.toMatch(
      /create (or replace )?view|platform_ops\.|platform_agg\.|grant usage|create role/i,
    );
  });
});
