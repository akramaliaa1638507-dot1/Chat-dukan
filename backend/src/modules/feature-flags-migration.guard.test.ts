import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 146: text checks over migration 59 (feature flags). They fail when any role gets a right on the table, when the reader is open to a role other than the backend and the worker,
// or when the table is not registered for isolation and privacy. The SQL itself is tested in supabase/tests/feature_flags.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const body = read("../../../supabase/migrations/20261222120000_feature_flags.sql").replace(
  /^--.*$/gm,
  "",
);

describe("migration 59: feature flags", () => {
  it("the table is closed to every role: row security on, all rights revoked, no policy, no grant on the table", () => {
    expect(body).toContain("alter table public.feature_flags enable row level security;");
    expect(body).toContain(
      "revoke all on public.feature_flags from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(body).not.toMatch(/create policy/);
    expect(body).not.toMatch(/grant [a-z, ()_]+ on public\.feature_flags/);
  });
  it("one reader: a definer function with an empty search path, no input, granted to the backend and the worker only", () => {
    expect(body).toContain("create function private.feature_flags_read()");
    expect(body).toContain("security definer");
    expect(body).toContain("set search_path = ''");
    expect(body).toContain("revoke all on function private.feature_flags_read() from public;");
    expect(body).toContain(
      "grant execute on function private.feature_flags_read() to app_api, app_worker;",
    );
    expect((body.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect((body.match(/create function/g) ?? []).length).toBe(1);
  });
  it("the scope and its value must fit, and one row exists per flag, scope and value", () => {
    expect(body).toContain("scope in ('global', 'country', 'shop')");
    expect(body).toContain("(scope = 'global' and scope_value is null)");
    expect(body).toContain(
      "create unique index feature_flags_one_row on public.feature_flags (flag_key, scope, coalesce(scope_value, ''));",
    );
  });
  it("the table is registered for isolation (platform) and privacy (only the staff id is personal)", () => {
    expect(read("../isolation/registry.ts")).toContain(
      '{ name: "public.feature_flags", kind: "platform", clientRead: false },',
    );
    expect(read("./privacy/data-map.ts")).toContain('table: "public.feature_flags"');
    expect(read("../../../supabase/tests/isolation_suite.sql")).toContain(
      "('public.feature_flags', 'platform', false),",
    );
  });
});
