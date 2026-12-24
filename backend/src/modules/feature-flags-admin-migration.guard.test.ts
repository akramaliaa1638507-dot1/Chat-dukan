import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 148: text checks over migration 60 (admin write path of the feature flags). They fail when a role gets a right on the tables, when a function skips the admin check,
// when a change is written without its log row, or when the log can be edited or deleted. The SQL itself is tested in supabase/tests/feature_flags_admin.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const body = read("../../../supabase/migrations/20261223120000_feature_flags_admin.sql").replace(
  /^--.*$/gm,
  "",
);
const fns = [
  ...body.matchAll(
    /create function private\.(admin_[a-z_]+)\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/g,
  ),
];

describe("migration 60: feature flags admin", () => {
  it("four functions, each a definer function with an empty search path that checks the admin role first", () => {
    expect(fns.map((m) => m[1])).toEqual([
      "admin_list_feature_flags",
      "admin_list_feature_flag_changes",
      "admin_set_feature_flag",
      "admin_clear_feature_flag",
    ]);
    expect((body.match(/security definer/g) ?? []).length).toBe(4);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(4);
    for (const m of fns)
      expect(
        m[3]?.trimStart().startsWith("begin\n  perform private.platform_admin_require(") ||
          m[3]?.includes("perform private.platform_admin_require("),
        m[1],
      ).toBe(true);
    expect(body).not.toMatch(/p_user|p_actor|p_changed_by/);
  });
  it("reading is open to support, engineer and super_admin; changing only to engineer and super_admin", () => {
    const roles = (name: string) =>
      fns
        .find((m) => m[1] === name)?.[3]
        ?.match(/platform_admin_require\(array\[([^\]]*)\]\)/)?.[1];
    expect(roles("admin_list_feature_flags")).toBe("'support', 'engineer', 'super_admin'");
    expect(roles("admin_list_feature_flag_changes")).toBe("'support', 'engineer', 'super_admin'");
    expect(roles("admin_set_feature_flag")).toBe("'engineer', 'super_admin'");
    expect(roles("admin_clear_feature_flag")).toBe("'engineer', 'super_admin'");
  });
  it("only the backend role may run them", () => {
    expect((body.match(/grant execute on function/g) ?? []).length).toBe(4);
    expect(body).not.toMatch(/grant execute on function [^;]* to [^;]*app_worker/);
    expect(body).not.toMatch(/grant execute on function [^;]* to [^;]*(anon|authenticated|public)/);
    expect((body.match(/revoke all on function/g) ?? []).length).toBe(4);
  });
  it("every change writes its log row in the same function, and the change needs a reason", () => {
    for (const name of ["admin_set_feature_flag", "admin_clear_feature_flag"]) {
      const f = fns.find((m) => m[1] === name)?.[3] ?? "";
      expect(f, name).toContain("insert into public.feature_flag_changes");
      expect(f, name).toContain("char_length(v_reason) > 300");
    }
  });
  it("the log is closed to every role and no function updates or deletes a log row", () => {
    expect(body).toContain("alter table public.feature_flag_changes enable row level security;");
    expect(body).toContain(
      "revoke all on public.feature_flag_changes from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(body).not.toMatch(/create policy/);
    expect(body).not.toMatch(/(update|delete from) public\.feature_flag_changes/);
    expect(body).toContain("check (old_enabled is distinct from new_enabled)");
  });
  it("the log table is registered for isolation and privacy", () => {
    expect(read("../isolation/registry.ts")).toContain(
      '{ name: "public.feature_flag_changes", kind: "platform", clientRead: false },',
    );
    expect(read("./privacy/data-map.ts")).toContain('table: "public.feature_flag_changes"');
    expect(read("../../../supabase/tests/isolation_suite.sql")).toContain(
      "('public.feature_flag_changes', 'platform', false),",
    );
  });
});
