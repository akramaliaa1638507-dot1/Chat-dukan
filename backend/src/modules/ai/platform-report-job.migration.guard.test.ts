import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 95 (old name 33D part 6): text checks over migration 43 (the role switch, the platform agent lookup, the delivery list, the 12 month purge).
// They fail when a function loses its system-actor check, can be called by a role other than the worker, changes something it should only read, or
// when the migration starts to change more than it says.
const sql = readFileSync(
  new URL(
    "../../../../supabase/migrations/20261205140000_platform_report_job.sql",
    import.meta.url,
  ),
  "utf8",
);
const code = sql.replace(/^\s*--.*$/gm, "");
const fn = (name: string): string =>
  (code.match(new RegExp(`create function private\\.${name}[\\s\\S]*?\\n\\$\\$;`)) ?? [""])[0];

describe("migration 43: platform report job", () => {
  it("the worker may switch to the platform AI role, for `set role` only where the server can say so; the role itself is not changed", () => {
    expect(code).toContain("server_version_num')::int >= 160000");
    expect(code).toContain("grant app_platform_ai to app_worker with inherit false, set true");
    expect(code).not.toMatch(
      /alter role|create role|grant (select|usage|execute|all)[^;]* to app_platform_ai/i,
    );
    expect((code.match(/grant app_platform_ai to/g) ?? []).length).toBe(2);
  });
  it("every function checks the actor is the system before it does anything", () => {
    for (const name of [
      "platform_report_agent",
      "platform_reports_to_deliver",
      "purge_platform_reports",
      "purge_platform_ai_runs",
    ]) {
      const f = fn(name);
      expect(f, name).toContain("security definer");
      expect(f, name).toContain("set search_path = ''");
      expect(f, name).toContain("if private.current_actor_type() <> 'system' then");
    }
  });
  it("the agent lookup answers only for the platform Company AI while it is active, and writes nothing", () => {
    const f = fn("platform_report_agent");
    expect(f).toContain(
      "a.scope_type = 'platform' and a.kind = 'company_assistant' and a.status = 'active'",
    );
    expect(f).toContain("stable");
    expect(f).not.toMatch(/\b(insert|update|delete)\b/i);
  });
  it("the delivery list is bounded (days 1 to 31, limit 1 to 50), undelivered only, oldest first, and writes nothing", () => {
    const f = fn("platform_reports_to_deliver");
    expect(f).toContain("p_days not between 1 and 31");
    expect(f).toContain("p_limit not between 1 and 50");
    expect(f).toContain("r.delivered_at is null");
    expect(f).toContain("order by r.created_at, r.id");
    expect(f).toContain("stable");
    expect(f).not.toMatch(/\b(insert|update|delete)\b/i);
  });
  it("the purges delete only rows older than 12 months, in exactly the two platform tables, and nothing else", () => {
    expect(fn("purge_platform_reports")).toContain(
      "delete from public.platform_reports where created_at < now() - interval '12 months'",
    );
    expect(fn("purge_platform_ai_runs")).toContain(
      "delete from public.platform_ai_runs where created_at < now() - interval '12 months'",
    );
    expect((code.match(/\bdelete from\b/g) ?? []).length).toBe(2);
    expect(code).not.toMatch(/\btruncate\b|platform_cost_entries/i);
  });
  it("granted to the worker only; nothing granted on a table; no table, view, policy or trigger is created", () => {
    expect(code).toMatch(
      /revoke all on function private\.platform_report_agent\(\), private\.platform_reports_to_deliver\(integer, integer\), private\.purge_platform_reports\(\), private\.purge_platform_ai_runs\(\) from public;/,
    );
    expect(code).toMatch(/grant execute on function [^;]* to app_worker;/);
    expect((code.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(code).not.toMatch(/grant (select|insert|update|delete)\b/i);
    expect(code).not.toMatch(
      /create (table|view|role|schema|policy|trigger|index)|create or replace|drop |alter table/i,
    );
    expect((code.match(/create function /g) ?? []).length).toBe(4);
  });
  it("the older migrations it builds on are unchanged in meaning (the delete guards that make the purge safe are still there)", () => {
    const m39 = readFileSync(
      new URL(
        "../../../../supabase/migrations/20261204120000_platform_reports_costs.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const m41 = readFileSync(
      new URL(
        "../../../../supabase/migrations/20261205120000_platform_ai_runs.sql",
        import.meta.url,
      ),
      "utf8",
    );
    expect(m39).toContain("if old.created_at >= now() - interval '12 months' then");
    expect(m41).toContain("if old.created_at >= now() - interval '12 months' then");
    expect(m39).toContain("create function private.mark_platform_report_delivered(p_id uuid)");
  });
});
