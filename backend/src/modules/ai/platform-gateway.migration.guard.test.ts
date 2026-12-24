import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 93 (old name 33D part 4b): text checks over migration 42 (the status list of platform AI runs, the platform limits read).
// They fail when the new function loses its actor or agent check, when it can be called by a role other than the worker, when it reads or writes
// outside its job, or when the migration starts to change more than it says.
const sql = readFileSync(
  new URL("../../../../supabase/migrations/20261205130000_platform_gateway.sql", import.meta.url),
  "utf8",
);
const code = sql.replace(/^\s*--.*$/gm, "");
const fn = (name: string): string =>
  (code.match(new RegExp(`create function private\\.${name}[\\s\\S]*?\\n\\$\\$;`)) ?? [""])[0];

describe("migration 42: platform gateway", () => {
  it("the status list gains no_prompt, and the old check is found by what it says, not by a guessed name", () => {
    expect(code).toContain("pg_get_constraintdef(con.oid) like '%over_budget%'");
    expect(code).toContain("raise exception 'the status check of platform_ai_runs was not found'");
    expect(code).toContain("add constraint platform_ai_runs_status_list");
    expect(code).toMatch(
      /check \(status in \('ok', 'blocked', 'over_budget', 'scope_denied', 'no_route', 'no_prompt', 'provider_failed', 'bad_output'\)\)/,
    );
  });
  it("the limits read is one definer function: empty search path, system or AI actor, the platform agent only, null otherwise", () => {
    const f = fn("ai_platform_limits");
    expect(f).toContain("security definer");
    expect(f).toContain("stable");
    expect(f).toContain("set search_path = ''");
    expect(f).toContain("if private.current_actor_type() not in ('system', 'ai') then");
    expect(f).toContain("a.scope_type = 'platform' and a.kind = 'company_assistant'");
    expect((f.match(/return null;/g) ?? []).length).toBe(2);
  });
  it("it reads only platform budget rows and USD cost of platform runs, with the same periods as the budget check of migration 41", () => {
    const f = fn("ai_platform_limits");
    expect(f).toContain(
      "scope_type = 'platform' and shop_id is null and agent_kind = 'company_assistant'",
    );
    expect(f).toContain("where r.currency = 'USD'");
    expect(f).toContain("date_trunc('day', now() at time zone 'utc') at time zone 'utc'");
    expect(f).toContain("date_trunc('month', now() at time zone 'utc') at time zone 'utc'");
    expect(f).toContain("greatest(b.limit_micros - v_spent, 0)");
    expect(f).not.toMatch(/\b(insert|update|delete)\b/i);
    expect(f).not.toContain("public.ai_runs");
  });
  it("granted to the worker only, nothing granted on a table", () => {
    expect(code).toContain("revoke all on function private.ai_platform_limits(uuid) from public;");
    expect((code.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(code).toContain(
      "grant execute on function private.ai_platform_limits(uuid) to app_worker;",
    );
    expect(code).not.toMatch(/grant (select|insert|update|delete|all)\b/i);
  });
  it("changes nothing else: no table, view, role, policy or trigger, and migration 41 itself is untouched in meaning", () => {
    expect(code).not.toMatch(
      /create (table|view|role|schema|policy|trigger)|create or replace|drop (table|view|function|trigger|policy)/i,
    );
    expect((code.match(/create function /g) ?? []).length).toBe(1);
    expect((code.match(/alter table /g) ?? []).length).toBe(2);
    const m41 = readFileSync(
      new URL(
        "../../../../supabase/migrations/20261205120000_platform_ai_runs.sql",
        import.meta.url,
      ),
      "utf8",
    );
    expect(m41).toContain("p_status text");
    expect(m41).toContain("'no_route', 'provider_failed', 'bad_output'");
  });
});
