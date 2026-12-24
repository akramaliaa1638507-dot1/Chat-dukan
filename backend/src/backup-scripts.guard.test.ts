import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 154: text checks over the backup scripts and their document. The scripts cannot run in CI (they need PostgreSQL tools and a database), so these fail when a safety rule of the restore drill
// is removed, when the roles the restore creates drift from the migrations, when the manifest names a table that no migration creates, or when the document cites a file that does not exist.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const migrations = readdirSync(resolve(root, "supabase/migrations"))
  .filter((f) => f.endsWith(".sql"))
  .map((f) => read(`supabase/migrations/${f}`))
  .join("\n");

describe("backup scripts (phase 154)", () => {
  it("both scripts stop on the first error; the backup is private to its owner", () => {
    for (const f of ["backup.sh", "restore-drill.sh"])
      expect(read(`scripts/backup/${f}`)).toContain("set -euo pipefail");
    expect(read("scripts/backup/backup.sh")).toContain("umask 077");
  });
  it("the backup saves the three schemas, in the custom format, encrypts when asked, and warns when it does not", () => {
    const s = read("scripts/backup/backup.sh");
    expect(s).toContain(
      "--format=custom --no-owner --schema=public --schema=private --schema=auth",
    );
    expect(s).toContain("BACKUP_GPG_RECIPIENT");
    expect(s).toContain("is NOT encrypted");
    expect(s).toContain("sha256sum");
  });
  it("the restore drill can never touch a live database: confirmation, not equal to the source, target must be empty", () => {
    const s = read("scripts/backup/restore-drill.sh");
    expect(s).toContain('[[ "${CONFIRM_FRESH_TARGET:-}" == "yes" ]]');
    expect(s).toContain('"$SOURCE_URL" == "$TARGET_URL"');
    expect(s).toContain("schemaname in ('public', 'private')");
    expect(s).toContain('[[ "$existing" != "0" ]]');
    const order = [
      '[[ "${CONFIRM_FRESH_TARGET:-}" == "yes" ]]',
      'existing="$(psql',
      "sha256sum -c",
      '-f "$dir/create-roles.sql"',
      "pg_restore --no-owner",
    ].map((x) => s.indexOf(x));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(s).not.toMatch(/drop (database|schema|table)|truncate|delete from/i);
  });
  it("the drill fails on a restore error or a difference in structure, and compares the same manifest on both sides", () => {
    const s = read("scripts/backup/restore-drill.sh");
    expect(s).toContain('if [[ "$restore_errors" -ne 0 || "$struct_ok" -ne 1 ]]; then');
    expect(s).toContain("manifest.sql");
    expect(read("scripts/backup/backup.sh")).toContain("manifest.sql");
    expect(s).toContain("grep '^struct\\.'");
  });
  it("the roles created before a restore include every role the migrations create", () => {
    const created = [...migrations.matchAll(/create role (\w+) nologin/g)].map(
      (m) => m[1] as string,
    );
    expect(created.length).toBeGreaterThanOrEqual(3);
    const roles = read("scripts/backup/create-roles.sql");
    for (const r of created) expect(roles, r).toContain(`'${r}'`);
    for (const r of ["anon", "authenticated", "service_role"]) expect(roles, r).toContain(`'${r}'`);
  });
  it("the manifest reads only tables that exist, and keeps its three kinds of line", () => {
    const sql = read("scripts/backup/manifest.sql");
    for (const t of [
      "customers",
      "messages",
      "orders",
      "payments",
      "inventory_levels",
      "audit_logs",
    ]) {
      expect(sql, t).toContain(`public.${t}`);
      expect(migrations, t).toMatch(new RegExp(`create table public\\.${t}\\b`));
    }
    expect(sql).toContain("private.webhook_events");
    expect(migrations).toMatch(/create table private\.webhook_events\b/);
    for (const k of [
      "struct.public_tables_with_rls",
      "struct.policies",
      "struct.definer_functions",
      "rows.orders",
      "time.newest_message_at",
    ])
      expect(sql).toContain(`'${k}'`);
  });
  it("the document and the drill log exist, cite only existing files, and say that nothing was run", () => {
    const doc = read("docs/10-backup-and-restore.md");
    expect(existsSync(resolve(root, "docs/runbooks/drill-log.md"))).toBe(true);
    expect(read("docs/runbooks/drill-log.md")).toContain("No drill has been run yet.");
    const cited = [
      ...doc.matchAll(/`((?:backend|shared|supabase|scripts|docs)\/[A-Za-z0-9_./-]+)`/g),
    ].map((m) => m[1] as string);
    expect(cited.length).toBeGreaterThan(5);
    for (const p of cited) expect(existsSync(resolve(root, p)), p).toBe(true);
    expect(doc).toContain("Nothing here has been run");
  });
});
