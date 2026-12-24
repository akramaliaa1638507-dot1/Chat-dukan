import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 159: text checks over migration 61 (account deletion, database side). They fail when the profile is no longer erased in place, when a function loses its safety (definer with an empty search path,
// the signed-in person only, app_api only), when the closed table gets a right, or when the registry, the privacy map or the document drift. The SQL itself is tested in supabase/tests/account_deletion.sql (not run yet).
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const raw = read("supabase/migrations/20261224120000_account_deletion.sql");
const sql = raw.replace(/^--.*$/gm, "");
const fns = [
  ...sql.matchAll(
    /create function private\.([a-z_]+)\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/g,
  ),
].filter((m) => m[1] !== "profiles_erased_guard");
const PERSON_FNS = [
  "account_deletion_current",
  "account_deletion_sole_owner_shops",
  "request_account_deletion",
  "cancel_account_deletion",
];

describe("migration 61: account deletion", () => {
  it("the profile is erased in place: its link to the sign-in is dropped, the erased state is enforced and only the system can set it", () => {
    expect(sql).toContain("alter table public.profiles drop constraint profiles_user_id_fkey;");
    expect(sql).toContain(
      "check (erased_at is null or (display_name is null and locale is null and status = 'disabled'))",
    );
    expect(sql).toContain("private.current_actor_type() <> 'system'");
    expect(sql).toContain("before update of erased_at on public.profiles");
    expect(sql).not.toMatch(/delete from (auth\.users|public\.profiles)/);
    expect(sql).not.toMatch(/drop table|truncate/i);
  });
  it("the request table is closed to every role and holds one open request per person for 14 days", () => {
    expect(sql).toContain(
      "alter table private.account_deletion_requests enable row level security;",
    );
    expect(sql).toContain(
      "revoke all on private.account_deletion_requests from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(sql).not.toMatch(/create policy/);
    expect(sql).toContain(
      "on private.account_deletion_requests (user_id) where status = 'pending'",
    );
    expect(sql).toContain("now() + interval '14 days'");
  });
  it("the four functions: definer, empty search path, the signed-in person only, granted to the backend role alone", () => {
    expect(fns.map((m) => m[1])).toEqual(PERSON_FNS);
    expect((sql.match(/security definer/g) ?? []).length).toBe(4);
    expect((sql.match(/set search_path = ''/g) ?? []).length).toBe(5); // four functions and the trigger function
    for (const m of fns) {
      expect(m[3], m[1]).toContain("current_setting('app.user_id', true)");
      expect(m[3], m[1]).toContain("errcode = 'CD151'");
      expect(m[2], m[1]).not.toMatch(/user/); // no person id is ever an argument: it is always the caller
    }
    expect((sql.match(/grant execute on function/g) ?? []).length).toBe(4);
    expect(sql).not.toMatch(
      /grant execute on function [^;]* to [^;]*(app_worker|anon|authenticated|public)/,
    );
    expect((sql.match(/revoke all on function/g) ?? []).length).toBe(4);
  });
  it("a request refuses staff, disabled or erased profiles, a second open request, and choices that do not cover exactly the shops the person solely owns", () => {
    const f = fns.find((m) => m[1] === "request_account_deletion")?.[3] ?? "";
    expect(f).toContain("private.admin_users");
    expect(f).toContain("errcode = 'CD152'");
    expect(f).toContain("errcode = 'CD153'");
    expect(f).toContain("errcode = 'CD154'");
    expect(f).toContain("errcode = 'CD155'");
    expect(f).toContain("p.erased_at is null");
    expect(f).toContain("v_needed @> v_given and v_given @> v_needed");
  });
  it("a cancel opens again only the shops this request closed, and only if they are still closed", () => {
    const f = fns.find((m) => m[1] === "cancel_account_deletion")?.[3] ?? "";
    expect(f).toContain("e ->> 'choice' = 'close'");
    expect(f).toContain("s.status = 'closed'");
    expect(f).toContain("errcode = 'CD156'");
  });
  it("the table is registered for isolation and privacy, and the profile entry says it is erased in place", () => {
    expect(read("backend/src/isolation/registry.ts")).toContain(
      '{ name: "private.account_deletion_requests", kind: "platform", clientRead: false },',
    );
    expect(read("supabase/tests/isolation_suite.sql")).toContain(
      "('private.account_deletion_requests', 'platform', false),",
    );
    const map = read("backend/src/modules/privacy/data-map.ts");
    expect(map).toContain('table: "private.account_deletion_requests"');
    expect(map).toContain("Erased IN PLACE by the account deletion flow");
  });
  it("the error codes of this migration (CD150 to CD156) are used by no other migration", () => {
    const dir = resolve(root, "supabase/migrations");
    for (const f of readdirSync(dir).filter(
      (x) => x.endsWith(".sql") && x !== "20261224120000_account_deletion.sql",
    )) {
      let text = readFileSync(resolve(dir, f), "utf8").replace(/^--.*$/gm, "");
      // The erase migration (62) reuses CD152 with the same meaning: this person is platform staff.
      if (f === "20261225120000_account_erase.sql") text = text.replace(/CD152/g, "");
      expect(text, f).not.toMatch(/CD15[0-6]/);
    }
    for (const c of ["CD150", "CD151", "CD152", "CD153", "CD154", "CD155", "CD156"])
      expect(sql, c).toContain(c);
  });
  it("the document names the migration, the eight blocking keys and the three phases, and cites only existing files", () => {
    const doc = read("docs/13-account-deletion.md");
    for (const k of [
      "orders.approved_by",
      "payments.confirmed_by",
      "refunds.requested_by",
      "refunds.decided_by",
      "returns.requested_by",
      "returns.decided_by",
      "deliveries.assignee_user_id",
      "deliveries.requested_by",
    ])
      expect(doc, k).toContain(`\`${k}\``);
    for (const p of ["| 159 |", "| 160 |", "| 161 |", "14 day wait", "7 years"])
      expect(doc, p).toContain(p);
    const cited = [
      ...doc.matchAll(/`((?:backend|shared|supabase|scripts|docs|loadtests)\/[A-Za-z0-9_./-]+)`/g),
    ].map((m) => m[1] as string);
    expect(cited.length).toBeGreaterThan(3);
    for (const p of cited) expect(existsSync(resolve(root, p)), p).toBe(true);
  });
});
