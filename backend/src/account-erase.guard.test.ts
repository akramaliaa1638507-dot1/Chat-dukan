import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 161: text checks over migration 62 (the erase after the wait) and its job. They fail when a function loses its safety (definer, empty search path,
// system only, worker only), when the erase starts to delete the profile or the sign-in, or when the job, the queue, the registry or the document drift.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string): string => readFileSync(resolve(root, p), "utf8");
const raw = read("supabase/migrations/20261225120000_account_erase.sql");
const sql = raw.replace(/^--.*$/gm, "");
const fns = [
  ...sql.matchAll(
    /create function private\.([a-z_]+)\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/g,
  ),
];
const NAMES = ["account_deletions_due", "erase_account", "complete_account_deletion"];

describe("migration 62: account erase", () => {
  it("three functions: definer, empty search path, system only, granted to the worker alone", () => {
    expect(fns.map((m) => m[1])).toEqual(NAMES);
    expect((sql.match(/security definer/g) ?? []).length).toBe(3);
    expect((sql.match(/set search_path = ''/g) ?? []).length).toBe(3);
    for (const m of fns) {
      expect(m[3], m[1]).toContain("private.current_actor_type() <> 'system'");
      expect(m[3], m[1]).toContain("errcode = 'CD157'");
    }
    expect((sql.match(/grant execute on function/g) ?? []).length).toBe(3);
    expect((sql.match(/to app_worker;/g) ?? []).length).toBe(3);
    expect(sql).not.toMatch(/to (app_api|authenticated|anon|public)\b/);
    expect(sql).toContain("revoke all on function private.erase_account(uuid) from public;");
  });
  it("it empties the profile in place and never deletes the profile or the sign-in", () => {
    expect(sql).toContain(
      "set display_name = null, locale = null, status = 'disabled', erased_at = now()",
    );
    expect(sql).not.toMatch(/delete from (auth\.users|public\.profiles)/);
    expect(sql).not.toMatch(/drop |truncate|alter table/i);
  });
  it("only a waiting request that is due is erased, and the request row is locked", () => {
    const erase = fns.find((m) => m[1] === "erase_account")![3]!;
    expect(erase).toContain("for update");
    expect(erase).toContain("v_status <> 'pending' or v_due > now()");
    expect(erase).toContain("private.admin_users");
    expect(erase).toContain("set status = 'closed'");
  });
  it("the done mark is a separate step and needs the erased profile", () => {
    const done = fns.find((m) => m[1] === "complete_account_deletion")![3]!;
    expect(done).toContain("erased_at is not null");
    expect(done).toContain("status = 'done'");
  });
});

describe("the erase job", () => {
  const catalog = read("backend/src/jobs/catalog.ts");
  const maintenance = read("backend/src/jobs/maintenance.ts");
  const worker = read("backend/src/worker.ts");
  const registry = read("backend/src/isolation/registry.ts");
  const job = read("backend/src/modules/account-deletion/erase.ts");
  it("is a scheduled platform task, registered in the catalog, the maintenance map, the worker and the registry", () => {
    expect(catalog).toContain('accountErase: "maintenance.account_erase"');
    expect(catalog).toMatch(
      /name: QUEUE\.accountErase, scope: "platform", source: "schedule", concurrency: 1/,
    );
    expect(maintenance).toContain("[QUEUE.accountErase]: accountErase");
    expect(worker).toContain("accountErase: { repo: pgAccountEraseRepo, authAdmin:");
    expect(registry).toContain('"maintenance.account_erase"');
  });
  it("it calls only the three functions, in separate transactions, and never an email, the sign-in or a person id log", () => {
    expect([...job.matchAll(/private\.([a-z_]+)\(/g)].map((m) => m[1]).sort()).toEqual([
      "account_deletions_due",
      "complete_account_deletion",
      "erase_account",
    ]);
    expect((job.match(/tx\.inJobTx\(null/g) ?? []).length).toBe(3);
    expect(job).not.toMatch(/auth\/v1|SERVICE_ROLE|fetch\(|userId: d\.userId|\{ userId/);
  });
  it("phase 162: the sign-in is deleted between the erase and the done mark, only through the port; with no port the request is never marked done", () => {
    const i = (x: string) => job.indexOf(x);
    expect(i("repo.erase(q, d.requestId)")).toBeLessThan(i("deps.authAdmin.deleteUser(d.userId)"));
    expect(i("deps.authAdmin.deleteUser(d.userId)")).toBeLessThan(
      i("repo.complete(q, d.requestId)"),
    );
    expect(job).toMatch(/if \(deps\.authAdmin === null\) \{[\s\S]*?continue;/);
  });
  it("docs/13 describes the phase", () => {
    expect(read("docs/13-account-deletion.md")).toMatch(/\| 161 \|.*erase/);
    expect(existsSync(resolve(root, "supabase/tests/account_erase.sql"))).toBe(true);
    expect(read("supabase/tests/run-all.sh")).toContain("account_erase.sql");
  });
});
