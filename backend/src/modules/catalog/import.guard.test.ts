import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_POLICIES } from "../../ratelimit/policy.js";
import { ROUTES, TABLES } from "../../isolation/registry.js";

// Static guards for phase 14 (migration 12 and the import route). Written, NOT run (owner testing policy).
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261108120000_catalog_import.sql");
const app = read("../../app.ts");

describe("migration 12", () => {
  it("one table, shop scoped, row security on, classified in the registry", () => {
    expect([...sql.matchAll(/create table public\.(\w+)/g)].map((m) => m[1])).toEqual([
      "catalog_import_batches",
    ]);
    expect(sql).toContain("alter table public.catalog_import_batches enable row level security");
    expect(TABLES.find((t) => t.name === "public.catalog_import_batches")?.kind).toBe("tenant");
    expect(sql).toMatch(
      /create policy catalog_import_batches_backend_all[\s\S]*shop_id = private\.current_shop_id\(\)/,
    );
  });
  it("append only: no update and no delete grant for any backend role, and the key is the idempotency key", () => {
    expect(sql).not.toMatch(/grant[^;]*\b(update|delete)\b[^;]*catalog_import_batches/i);
    expect(sql).toContain("primary key (shop_id, import_id, batch_no)");
  });
  it("only a person imports", () => {
    expect(sql).toContain(
      "create trigger catalog_import_batches_human_only before insert on public.catalog_import_batches",
    );
  });
  it("stores no rows and no cell values", () => {
    for (const bad of ["rows jsonb", "cells", "payload"])
      expect(sql.toLowerCase(), bad).not.toMatch(new RegExp(`^\\s+${bad}`, "m"));
  });
});

describe("import route", () => {
  it("needs catalog.write and is registered once", () => {
    const mine = ROUTES.filter((r) => r.file === "products.ts" && r.path === "/import");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ method: "POST", permission: "catalog.write", scope: "shop" });
  });
  it("has its own, tighter rate policy", () => {
    expect(DEFAULT_POLICIES.catalogImport.limit).toBeLessThan(DEFAULT_POLICIES.catalog.limit);
  });
  it("the larger body limit applies to the import route only and comes before the global small limit", () => {
    const big = app.indexOf(
      'app.use("/v1/shops/:shopId/products/import", express.json({ limit: "1mb" }))',
    );
    const small = app.indexOf('app.use(express.json({ limit: "100kb" }))');
    expect(big).toBeGreaterThan(-1);
    expect(small).toBeGreaterThan(big);
    expect(app.match(/express\.json\(/g)).toHaveLength(2);
  });
});
