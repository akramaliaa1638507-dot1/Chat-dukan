import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TABLES } from "../isolation/registry.js";
import {
  COUNTRIES,
  CURRENCIES,
  LANGUAGES,
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
} from "@chatdukan/shared";

// The SQL seeds are written by hand from the TypeScript registries. These tests fail when they drift.
const dir = new URL("../../../supabase/migrations/", import.meta.url);
const sql = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(new URL(f, dir), "utf8"))
  .join("\n");

function insertBlock(table: string): string {
  const start = sql.indexOf(`insert into public.${table} `);
  expect(start, `insert for ${table}`).toBeGreaterThan(-1);
  return sql.slice(start, sql.indexOf(";", start));
}

/** Several migrations may add rows to the same table (permissions grew in phases 4B and 8A). */
function allInsertBlocks(table: string): string {
  const blocks: string[] = [];
  let from = 0;
  for (;;) {
    const start = sql.indexOf(`insert into public.${table} `, from);
    if (start === -1) break;
    const end = sql.indexOf(";", start);
    blocks.push(sql.slice(start, end));
    from = end;
  }
  expect(blocks.length, `insert for ${table}`).toBeGreaterThan(0);
  return blocks.join("\n");
}

function firstColumn(block: string): string[] {
  return [...block.matchAll(/^\s*\('([^']+)'/gm)].map((m) => m[1] as string);
}

describe("migration seeds match the TypeScript registries", () => {
  it("countries", () => {
    expect(firstColumn(insertBlock("countries")).sort()).toEqual(
      COUNTRIES.map((c) => c.code).sort(),
    );
  });
  it("languages", () => {
    expect(firstColumn(insertBlock("languages")).sort()).toEqual(
      LANGUAGES.map((l) => l.code).sort(),
    );
  });
  it("currencies", () => {
    expect(firstColumn(insertBlock("currencies")).sort()).toEqual(
      CURRENCIES.map((c) => c.code).sort(),
    );
  });
  it("permissions", () => {
    expect(firstColumn(allInsertBlocks("permissions")).sort()).toEqual([...PERMISSIONS].sort());
    // platform permissions are never database rows (shop roles must not be able to hold them)
    for (const k of PLATFORM_PERMISSIONS) expect(sql).not.toContain(`'${k}'`);
  });
  it("every system-role permission named in SQL is a real permission", () => {
    const names = [...sql.matchAll(/p\.key in \(([^)]*)\)/g)].flatMap((m) =>
      [...(m[1] ?? "").matchAll(/'([^']+)'/g)].map((x) => x[1] as string),
    );
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(PERMISSIONS as readonly string[]).toContain(n);
  });
});

describe("migration guardrails (docs/03 section 5 item 8, first version)", () => {
  it("every table created in public enables row level security", () => {
    const created = [...sql.matchAll(/create table public\.(\w+)/g)].map((m) => m[1] as string);
    expect(created.length).toBeGreaterThan(0);
    for (const t of created)
      expect(sql, t).toContain(`alter table public.${t} enable row level security`);
  });
  it("every table created in public has at least one policy", () => {
    const created = [...sql.matchAll(/create table public\.(\w+)/g)].map((m) => m[1] as string);
    // A platform table with row level security and no policy is closed to every backend role on purpose.
    const closed = TABLES.filter((x) => x.kind === "platform").map((x) => x.name);
    for (const t of created.filter((x) => !closed.includes(`public.${x}`)))
      expect(sql, t).toMatch(new RegExp(`create policy \\w+ on public\\.${t} `));
  });
  it("no policy for a backend role uses a client-supplied value", () => {
    expect(sql).not.toMatch(/current_setting\('request\./);
  });
});

describe("account security function (phase 5, migration 4)", () => {
  const start = sql.indexOf("create or replace function private.account_security");
  const body = sql.slice(start);

  it("exists", () => {
    expect(start).toBeGreaterThan(-1);
  });
  it("is security definer with an empty search_path (cannot be hijacked)", () => {
    expect(body).toMatch(/security definer\s+set search_path = ''/);
  });
  it("answers only for the user set as app.user_id", () => {
    expect(body).toContain("p_user_id = private.current_user_id()");
  });
  it("counts only verified factors", () => {
    expect(body).toContain("f.status = 'verified'");
  });
  it("is revoked from everyone and granted to app_api only", () => {
    expect(body).toContain("revoke all on function private.account_security(uuid) from public;");
    const grants = [
      ...body.matchAll(
        /grant execute on function private\.account_security\(uuid\) to ([\w, ]+);/g,
      ),
    ].map((m) => m[1]);
    expect(grants).toEqual(["app_api"]);
  });
  it("gives no table in the auth schema to any backend role", () => {
    expect(sql).not.toMatch(/grant [^;]*on[^;]*auth\.[^;]*to[^;]*app_(api|worker)/);
  });
});

describe("audit log and secrets (phase 6, migration 5)", () => {
  const start = sql.indexOf("-- Phase 6, migration 5");
  const end = sql.indexOf("-- Phase 8A, migration 6");
  const m5 = sql.slice(start, end === -1 ? undefined : end); // only migration 5, later migrations have their own tests

  it("exists", () => {
    expect(start).toBeGreaterThan(-1);
  });
  it("audit_logs is append-only: no update or delete grant, and triggers refuse both and truncate", () => {
    expect(m5).toMatch(/grant select, insert on public\.audit_logs to app_api;/);
    expect(m5).toMatch(/grant insert on public\.audit_logs to app_worker;/);
    expect(m5).not.toMatch(/grant [^;]*(update|delete|truncate)[^;]*on public\.audit_logs/);
    expect(m5).toContain("before update or delete on public.audit_logs");
    expect(m5).toContain("before truncate on public.audit_logs");
  });
  it("audit_logs insert policy pins the shop and the acting user, and allows scope shop only", () => {
    const policy = m5.slice(m5.indexOf("create policy audit_logs_backend_insert"));
    const body = policy.slice(0, policy.indexOf(";"));
    expect(body).toContain("scope_type = 'shop'");
    expect(body).toContain("shop_id = private.current_shop_id()");
    expect(body).toContain("actor_id = private.current_user_id()");
    expect(body).not.toContain("'admin'");
  });
  it("audit_logs has no foreign key (history must outlive shops and users)", () => {
    const table = m5.slice(
      m5.indexOf("create table public.audit_logs"),
      m5.indexOf("create index audit_logs_shop_idx"),
    );
    expect(table).not.toMatch(/references /);
  });
  it("every new table in public or private enables row level security and has a policy", () => {
    const created = [...m5.matchAll(/create table ((?:public|private)\.\w+)/g)].map(
      (m) => m[1] as string,
    );
    expect(created.sort()).toEqual([
      "private.integration_credentials",
      "public.audit_logs",
      "public.integration_accounts",
    ]);
    for (const t of created) {
      expect(m5, t).toContain(`alter table ${t} enable row level security`);
      expect(m5, t).toMatch(new RegExp(`create policy \\w+ on ${t.replace(".", "\\.")} `));
    }
  });
  it("no client role (anon, authenticated) gets any grant on the new tables", () => {
    expect(m5).not.toMatch(/grant [^;]*to [^;]*\b(anon|authenticated)\b/);
    for (const t of [
      "public.audit_logs",
      "public.integration_accounts",
      "private.integration_credentials",
    ]) {
      expect(m5).toMatch(
        new RegExp(
          `revoke all on ${t.replace(".", "\\.")} from public, anon, authenticated, app_api, app_worker;`,
        ),
      );
    }
  });
  it("credentials: no delete grant, a revoked row has no secret, sizes are checked", () => {
    expect(m5).not.toMatch(/grant [^;]*delete[^;]*on private\.integration_credentials/);
    expect(m5).toContain("integration_credentials_live_or_revoked");
    expect(m5).toContain("octet_length(wrapped_key) = 48");
    expect(m5).toContain("octet_length(nonce) = 12");
  });
  it("credentials are tied to their shop (composite foreign key)", () => {
    expect(m5).toMatch(
      /foreign key \(shop_id, integration_account_id\)\s+references public\.integration_accounts \(shop_id, id\)/,
    );
  });
  it("the rotation function is security definer, ids only, granted to the worker only", () => {
    const fn = m5.slice(m5.indexOf("create or replace function private.list_stale_credentials"));
    expect(fn).toMatch(/security definer\s+set search_path = ''/);
    expect(fn).toContain("returns table (shop_id uuid, integration_account_id uuid)");
    expect(fn).not.toMatch(/select [^;]*(ciphertext|wrapped_key|nonce)/);
    expect(fn).toContain(
      "revoke all on function private.list_stale_credentials(text, integer, integer) from public;",
    );
    const grants = [
      ...fn.matchAll(
        /grant execute on function private\.list_stale_credentials\(text, integer, integer\) to ([\w, ]+);/g,
      ),
    ].map((m) => m[1]);
    expect(grants).toEqual(["app_worker"]);
  });
  it("no key material of any kind is written in the migration", () => {
    expect(m5).not.toMatch(/[A-Za-z0-9+/]{40,}={0,2}/);
  });
});
