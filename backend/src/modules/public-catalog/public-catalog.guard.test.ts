import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHOP_SLUG_PATTERN } from "@chatdukan/shared";
import { ROUTES } from "../../isolation/registry.js";

// Text checks only (no database): they run in CI and fail when the public page loses one of its guard rails.
const migrationsDir = new URL("../../../../supabase/migrations/", import.meta.url);
const file = readdirSync(migrationsDir).find((f) => f.endsWith("_public_catalog.sql")) ?? "";
const migration = readFileSync(new URL(file, migrationsDir), "utf8");
const migrationCode = migration
  .split("\n")
  .filter((l) => !l.trim().startsWith("--"))
  .join("\n"); // comments may say "anon"
const allSql = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .map((f) => readFileSync(new URL(f, migrationsDir), "utf8"))
  .join("\n");
const repoSource = readFileSync(new URL("./repo.ts", import.meta.url), "utf8");
const serviceSource = readFileSync(new URL("./service.ts", import.meta.url), "utf8");
const publicRoute = readFileSync(
  new URL("../../routes/public-catalog.ts", import.meta.url),
  "utf8",
);
const appSource = readFileSync(new URL("../../app.ts", import.meta.url), "utf8");

const code = (s: string) =>
  s
    .split("\n")
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");
const sqlStrings = (s: string) =>
  [...s.matchAll(/`([^`]*)`|"((?:select|insert|update)[^"]*)"/g)].map((m) => m[1] ?? m[2] ?? "");

describe("migration 14", () => {
  it("creates no table and grants nothing to anon, authenticated or the worker", () => {
    expect(migrationCode).not.toMatch(/create table/i);
    expect(migrationCode).not.toMatch(
      /\bgrant\b[^;]*\bto\b[^;]*\b(anon|authenticated|app_worker)\b/i,
    );
  });
  it("both functions are security definer with an empty search path, revoked from public and granted to app_api only", () => {
    for (const fn of [
      "private.set_catalog_enabled(uuid, boolean)",
      "private.public_catalog_shop(text)",
    ]) {
      const start = migration.indexOf(`create function ${fn.split("(")[0]}`);
      expect(start, fn).toBeGreaterThan(-1);
      const body = migration.slice(
        start,
        migration.indexOf("$$;", migration.indexOf("$$", start + 10) + 2) + 3,
      );
      expect(body, fn).toMatch(/security definer/);
      expect(body, fn).toMatch(/set search_path = ''/);
      expect(migration, fn).toContain(`revoke all on function ${fn} from public;`);
      expect(migration, fn).toContain(`grant execute on function ${fn} to app_api;`);
    }
  });
  it("the switch checks the request context, a human actor, catalog.write and the shop status", () => {
    const body = migration.slice(
      migration.indexOf("create function private.set_catalog_enabled"),
      migration.indexOf("create function private.public_catalog_shop"),
    );
    for (const needle of [
      "private.current_shop_id()",
      "private.current_user_id()",
      "private.current_actor_type() <> 'user'",
      "'catalog.write'",
      "m.status = 'active'",
      "errcode = 'CD042'",
      "p_enabled and v_status <> 'active'",
    ]) {
      expect(body, needle).toContain(needle);
    }
  });
  it("the lookup is for an active shop with the page on, takes the slug rule of the shops table, and returns four columns", () => {
    const body = migration.slice(migration.indexOf("create function private.public_catalog_shop"));
    expect(body).toContain("s.catalog_enabled");
    expect(body).toContain("s.status = 'active'");
    expect(body).toContain("returns table (shop_id uuid, name text, currency text, language text)");
    const pattern = /p_slug ~ '([^']+)'/.exec(body)?.[1];
    expect(pattern).toBe(SHOP_SLUG_PATTERN.source);
    expect(allSql).toContain(`check (slug ~ '${SHOP_SLUG_PATTERN.source}')`);
  });
  it("a shop starts with the page off (the column default is false)", () => {
    expect(allSql).toMatch(/catalog_enabled boolean not null default false/);
  });
});

describe("repo", () => {
  it("never reads a SKU, a stock number, an author, an attribute blob or tracking in any SQL string", () => {
    const publicPart = repoSource.slice(0, repoSource.indexOf("the merchant switch"));
    for (const sql of sqlStrings(code(publicPart))) {
      for (const word of [
        "sku",
        "on_hand",
        "reserved",
        "created_by",
        "updated_by",
        "attributes",
        "tracking",
        "shop_id as",
        "p.shop_id,",
        "v.shop_id,",
      ]) {
        expect(sql.toLowerCase(), word).not.toContain(word);
      }
    }
  });
  it("every product query is limited to the shop id parameter and to offered products", () => {
    expect(repoSource).toContain("p.shop_id = $1 and p.status = 'active'");
    expect(repoSource).toContain("x.status = 'active'");
    expect(repoSource).toContain("v.shop_id = $1");
  });
  it("only reads: no insert, update or delete in the public part", () => {
    const publicPart = repoSource.slice(0, repoSource.indexOf("the merchant switch"));
    expect(code(publicPart)).not.toMatch(/\b(insert into|update public|delete from)\b/i);
  });
});

describe("service and route", () => {
  it("the public service uses job transactions only (no person, no write), the first one without a shop", () => {
    const pub = code(serviceSource.slice(0, serviceSource.indexOf("the merchant switch"))).replace(
      /^import .*$/gm,
      "",
    ); // the import lines are shared with the merchant switch below
    expect(pub).toContain("tx.inJobTx(null,");
    expect(pub).toContain("tx.inJobTx(shop.shop_id,");
    expect(pub).not.toMatch(/inShopTx|inUserTx|inAgentTx|writeAudit/);
  });
  it("the public route has no sign-in or membership check, takes only a slug, and is limited per IP", () => {
    const route = code(publicRoute);
    expect(route).not.toMatch(/requireShop|requireAuth|getAuth|getShop|req\.shop|req\.body|shopId/);
    expect(route).toContain("limits.publicCatalog");
    expect(route).toContain("publicCatalogPageSchema.parse(");
  });
  it("the registry lists exactly one public_shop route, with no permission", () => {
    const rows = ROUTES.filter((r) => r.scope === "public_shop");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      file: "public-catalog.ts",
      method: "GET",
      path: "/:slug",
      mount: "/v1/public/catalog",
    });
    expect(rows[0]?.permission).toBeUndefined();
  });
  it("the public router is mounted before the signed-in router", () => {
    const pub = appSource.indexOf('app.use("/v1/public/catalog"');
    const signedIn = appSource.indexOf('app.use("/v1", api)');
    expect(pub).toBeGreaterThan(-1);
    expect(pub).toBeLessThan(signedIn);
    expect(appSource.indexOf("limits.ip")).toBeLessThan(pub); // the global per-IP limit still applies first
  });
  it("the shop-scoped switch routes sit under the signed-in router, not before it", () => {
    expect(appSource.indexOf('api.use("/shops/:shopId/catalog-page"')).toBeGreaterThan(
      appSource.indexOf("api.use(requireAuth"),
    );
  });
});
