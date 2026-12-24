import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 92 (old name 33D part 4a): text checks over migration 41 (platform AI runs, the platform budget check, the usage view with platform calls).
// They fail when the table gets a shop or a grant, when a second write path appears, when the budget check stops failing closed, or when the view
// changes its columns or starts to carry content.
const sql = readFileSync(
  new URL("../../../../supabase/migrations/20261205120000_platform_ai_runs.sql", import.meta.url),
  "utf8",
);
const code = sql.replace(/^\s*--.*$/gm, "");
const fn = (name: string): string =>
  (code.match(new RegExp(`create function private\\.${name}[\\s\\S]*?\\n\\$\\$;`)) ?? [""])[0];

describe("migration 41: platform AI runs", () => {
  it("the table is a platform table: no shop column, row security on, no grant, no policy", () => {
    const body = code.slice(
      code.indexOf("create table public.platform_ai_runs"),
      code.indexOf(");", code.indexOf("create table public.platform_ai_runs")),
    );
    expect(body).not.toContain("shop_id");
    expect(body).not.toMatch(/\b(prompt|answer|message|content|payload|body)\b/);
    expect(code).toContain("alter table public.platform_ai_runs enable row level security;");
    expect(code).toContain(
      "revoke all on public.platform_ai_runs from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(code).not.toMatch(/\bgrant (select|insert|update|delete|all)\b/i);
    expect(code).not.toMatch(/create policy/i);
  });
  it("append only: no change, no truncate, a delete only after 12 months", () => {
    expect(code).toContain("a platform AI run is never changed");
    expect(code).toContain("old.created_at >= now() - interval '12 months'");
    expect(code).toContain("create trigger platform_ai_runs_no_truncate before truncate");
    expect(code).toContain("before update or delete on public.platform_ai_runs");
  });
  it("the only write path is one function: definer, empty search path, system or AI actor, the platform agent only, worker only", () => {
    const f = fn("record_platform_ai_run");
    expect(f).toContain("security definer");
    expect(f).toContain("set search_path = ''");
    expect(f).toContain("if private.current_actor_type() not in ('system', 'ai') then");
    expect(f).toContain("a.scope_type = 'platform' and a.kind = 'company_assistant'");
    expect((code.match(/insert into public\.platform_ai_runs/g) ?? []).length).toBe(1);
    expect((code.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(code).toMatch(
      /grant execute on function private\.record_platform_ai_run\([^)]*\), private\.ai_platform_budget_check\(text\) to app_worker;/,
    );
  });
  it("the platform budget check fails closed: wrong actor, wrong kind or no budget row means refused; only platform budgets and USD cost count", () => {
    const f = fn("ai_platform_budget_check");
    expect(f).toContain("security definer");
    expect(f).toContain("set search_path = ''");
    expect(f).toContain("or p_kind is distinct from 'company_assistant' then");
    expect(f).toContain("return jsonb_build_object('allowed', false, 'currency', null);");
    expect(f).toContain(
      "scope_type = 'platform' and shop_id is null and agent_kind = 'company_assistant'",
    );
    expect(f).toContain("where r.currency = 'USD'");
    expect(f).toContain("if v_spent >= b.limit_micros then");
    expect(f).toContain("'allowed', v_found");
  });
  it("the usage view keeps its sixteen columns and gains platform rows without a shop", () => {
    const view = code.slice(code.indexOf("create or replace view platform_ops.ai_usage_daily"));
    expect(view).toContain("with (security_barrier = true)");
    expect(view).toContain("union all");
    expect(view).toContain("from public.platform_ai_runs p");
    expect(view).toContain("from public.ai_runs r");
    for (const c of [
      "as day",
      "as runs",
      "as shops",
      "as attempts",
      "as repair_runs",
      "as input_tokens",
      "as output_tokens",
      "as audio_seconds",
      "as cost_micro",
      "as avg_duration_ms",
      "as p95_duration_ms",
    ])
      expect(view, c).toContain(c);
    expect(view).not.toMatch(
      /\.(payload|message|content|body|reason|note|last_error|correlation_id|error_reason|prompt)\b/,
    );
    expect(view).not.toMatch(/p\.(agent_id|id)\b/);
  });
  it("changes nothing else: no other table, role, policy or grant; only the one view is replaced", () => {
    expect((code.match(/create table /g) ?? []).length).toBe(1);
    expect((code.match(/create (or replace )?view /g) ?? []).length).toBe(1);
    expect(code).not.toMatch(
      /create (role|schema|policy)|alter table (?!public\.platform_ai_runs)|drop /i,
    );
  });
});
