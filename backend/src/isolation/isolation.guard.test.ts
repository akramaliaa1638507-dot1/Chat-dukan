import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ADMIN_SURFACES,
  ALLOWED_MOUNTS,
  JOB_TYPES,
  ROUTES,
  STORAGE_BUCKETS,
  TABLES,
} from "./registry.js";

// Text checks only (no database, no server): they run in CI and fail when something new is added without
// being classified in registry.ts. The behavior itself is tested by isolation_suite.sql and isolation.http.test.ts.
const migrationsDir = new URL("../../../supabase/migrations/", import.meta.url);
const sql = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(new URL(f, migrationsDir), "utf8"))
  .join("\n");
const suite = readFileSync(
  new URL("../../../supabase/tests/isolation_suite.sql", import.meta.url),
  "utf8",
);
const routesDir = new URL("../routes/", import.meta.url);
const routeFiles = readdirSync(routesDir).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
);
const appSource = readFileSync(new URL("../app.ts", import.meta.url), "utf8");

const createdTables = [...sql.matchAll(/create table ((?:public|private)\.\w+)/g)].map(
  (m) => m[1] as string,
);

function tableStatement(name: string): string {
  const start = sql.indexOf(`create table ${name} (`);
  return sql.slice(start, sql.indexOf("\n);", start)).replace(/--.*$/gm, "");
}

describe("tables", () => {
  it("every table created by a migration is classified in the registry, and the registry has no ghost", () => {
    expect([...createdTables].sort()).toEqual(TABLES.map((t) => t.name).sort());
  });

  it("the SQL suite registry block equals the TypeScript registry", () => {
    const block = suite.slice(suite.indexOf("-- registry:begin"), suite.indexOf("-- registry:end"));
    const rows = [
      ...block.matchAll(/\('((?:public|private)\.\w+)',\s*'(\w+)',\s*(true|false)\)/g),
    ].map((m) => `${m[1]}|${m[2]}|${m[3]}`);
    const expected = TABLES.map((t) => `${t.name}|${t.kind}|${t.clientRead}`);
    expect(rows.sort()).toEqual(expected.sort());
  });

  it("every table has row level security enabled", () => {
    for (const t of TABLES)
      expect(sql, t.name).toContain(`alter table ${t.name} enable row level security`);
  });

  it("a tenant table has a shop_id column and a backend policy that pins it to the transaction's shop", () => {
    for (const t of TABLES.filter((x) => x.kind === "tenant")) {
      expect(tableStatement(t.name), t.name).toMatch(/\bshop_id uuid/);
      const policies = [
        ...sql.matchAll(
          new RegExp(`create policy \\w+ on ${t.name.replace(".", "\\.")} [^;]*;`, "g"),
        ),
      ].map((m) => m[0]);
      expect(
        policies.some((p) => p.includes("private.current_shop_id()")),
        t.name,
      ).toBe(true);
    }
  });

  it("only tables registered as clientRead are granted to the authenticated role, and never anon", () => {
    const granted = new Set<string>();
    for (const m of sql.matchAll(/^grant [^;]*? on ([^;]*?) to ([^;]*);/gims)) {
      const roles = (m[2] ?? "").split(",").map((r) => r.trim());
      if (roles.includes("anon")) throw new Error(`anon is granted on ${m[1]}`);
      if (!roles.includes("authenticated")) continue;
      for (const t of (m[1] ?? "").split(",").map((x) => x.trim()))
        if (/^(public|private)\./.test(t)) granted.add(t);
    }
    expect([...granted].sort()).toEqual(
      TABLES.filter((t) => t.clientRead)
        .map((t) => t.name)
        .sort(),
    );
  });

  it("platform tables have no shop_id and no grant to the shop-scoped backend roles", () => {
    for (const t of TABLES.filter((x) => x.kind === "platform")) {
      expect(tableStatement(t.name), t.name).not.toMatch(/\bshop_id\b/);
      const re = new RegExp(
        `^grant [^;]*on[^;]*${t.name.replace(".", "\\.")}[^;]*to[^;]*app_(api|worker)`,
        "ims",
      );
      expect(sql, t.name).not.toMatch(re);
    }
  });

  it("no migration touches storage until a bucket is registered", () => {
    const usesStorage = /\bstorage\.(buckets|objects)\b/.test(sql);
    expect(usesStorage).toBe(STORAGE_BUCKETS.length > 0);
  });
});

describe("routes", () => {
  const declared = routeFiles.flatMap((file) => {
    const src = readFileSync(new URL(file, routesDir), "utf8");
    return [...src.matchAll(/router\.(get|post|put|patch|delete)\(\s*"([^"]*)"([^]*?)=>/g)].map(
      (m) => ({
        file,
        method: (m[1] as string).toUpperCase(),
        path: m[2] as string,
        head: m[3] as string,
      }),
    );
  });

  it("every declared route is classified in the registry, and the registry has no ghost", () => {
    const a = declared.map((d) => `${d.file} ${d.method} ${d.path}`).sort();
    const b = ROUTES.map((r) => `${r.file} ${r.method} ${r.path}`).sort();
    expect(a).toEqual(b);
  });

  it("a shop route checks the membership and permission first, and applies the shop limit only after it", () => {
    for (const r of ROUTES.filter((x) => x.scope === "shop")) {
      const d = declared.find(
        (x) => x.file === r.file && x.method === r.method && x.path === r.path,
      );
      expect(d, `${r.file} ${r.path}`).toBeDefined();
      // A router may keep the chain in `const guard = [...]` and spread it into each route.
      const chain =
        /const guard = \[([^\]]*)\]/.exec(
          readFileSync(new URL(`../routes/${r.file}`, import.meta.url), "utf8"),
        )?.[1] ?? "";
      const head = (d?.head ?? "").replace("...guard", chain);
      const at = head.indexOf("requireShop(");
      expect(at, `${r.file} ${r.path} must use requireShop`).toBeGreaterThan(-1);
      expect(head, `${r.file} ${r.path}`).toContain(`"${r.permission}"`);
      const shopLimit = head.indexOf("limits.shop");
      if (shopLimit > -1) expect(shopLimit).toBeGreaterThan(at);
    }
  });

  it("a non-shop route never reads a shop id from the URL or the body", () => {
    for (const r of ROUTES.filter((x) => x.scope !== "shop")) {
      const d = declared.find(
        (x) => x.file === r.file && x.method === r.method && x.path === r.path,
      );
      expect(d?.head ?? "", `${r.file} ${r.path}`).not.toContain("requireShop(");
      expect(r.path, r.path).not.toContain(":shopId");
    }
  });

  it("the app mounts only registered prefixes (nothing under /admin until it is registered)", () => {
    // api is the router mounted at /v1, so its paths are relative to /v1
    const mounts = [...appSource.matchAll(/\b(app|api)\.use\(\s*"(\/[^"]*)"/g)].map(
      (m) => (m[1] === "api" ? "/v1" : "") + (m[2] as string),
    );
    for (const m of mounts) {
      if (m.startsWith("/admin")) expect(ADMIN_SURFACES, m).toContain(m);
      else expect(ALLOWED_MOUNTS, m).toContain(m);
    }
    expect(ADMIN_SURFACES).toHaveLength(0);
  });

  it("route mounts in the registry are all allowed", () => {
    for (const r of ROUTES) if (r.mount !== "") expect(ALLOWED_MOUNTS).toContain(r.mount);
  });
});

describe("jobs and files", () => {
  it("the one storage bucket is customer-media: private, no policy for browsers, and every file path starts with the shop id (migration 23, phase 22F)", () => {
    expect([...STORAGE_BUCKETS]).toEqual(["customer-media"]);
    expect(sql).toContain("values ('customer-media', 'customer-media', false)");
    expect(sql).not.toMatch(/create policy[^;]*storage\.objects/i);
    expect(sql).toMatch(/storage_path like shop_id::text \|\| '\/%'/);
  });
  it("job types are registered (phase 18): the catalog test checks the list equals the queues, jobs.guard.test.ts checks how they run", () => {
    expect(JOB_TYPES.length).toBeGreaterThan(0);
    expect(new Set(JOB_TYPES).size).toBe(JOB_TYPES.length);
  });
});
