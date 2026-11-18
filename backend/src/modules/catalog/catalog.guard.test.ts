import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTES, TABLES } from "../../isolation/registry.js";
import { SEED_CATEGORIES, SEED_DEFS, SEED_UNITS } from "../../test-support/fake-catalog.js";

// Text guards for phase 13: the SQL seed, the test fakes and the registry must say the same thing, and the rules that make
// "a new business category is data, not a table" stay true.
const sql = readFileSync(
  new URL("../../../../supabase/migrations/20261106120000_catalog.sql", import.meta.url),
  "utf8",
);
const block = (name: string) =>
  (sql.match(new RegExp(`insert into public\\.${name}[^;]*;`, "s")) ?? [""])[0];

describe("migration 10 seed equals the test seed", () => {
  it("units", () => {
    const codes = [...block("catalog_units").matchAll(/\('([a-z]+)', '(\w+)', (true|false)/g)].map(
      (m) => `${m[1]}:${m[2]}:${m[3]}`,
    );
    expect(codes.sort()).toEqual(
      SEED_UNITS.map((u) => `${u.code}:${u.kind}:${u.allows_fraction}`).sort(),
    );
  });
  it("categories", () => {
    const rows = [
      ...block("catalog_categories").matchAll(/\('([a-z_]+)', null, '[^']*', '(\w+)', '(\w+)'\)/g),
    ].map((m) => `${m[1]}:${m[2]}:${m[3]}`);
    expect(rows.sort()).toEqual(
      SEED_CATEGORIES.map((c) => `${c.key}:${c.default_unit}:${c.default_tracking}`).sort(),
    );
  });
  it("attribute definitions (category, key, level, type, required)", () => {
    const rows = [
      ...block("catalog_attribute_defs").matchAll(
        /\('([a-z_]+)', '([a-z_]+)', '(product|variant)', '(\w+)', '[^']*', (true|false)/g,
      ),
    ].map((m) => `${m[1]}.${m[2]}:${m[3]}:${m[4]}:${m[5]}`);
    expect(rows.sort()).toEqual(
      SEED_DEFS.map(
        (d) => `${d.category}.${d.key}:${d.level}:${d.value_type}:${d.required}`,
      ).sort(),
    );
  });
});

describe("rule A: categories are data", () => {
  it("products and variants keep category specific values in jsonb, not in columns", () => {
    expect(sql).toMatch(
      /category_key text not null default 'general' references public\.catalog_categories/,
    );
    expect(sql).toMatch(
      /attributes jsonb not null default '\{\}'::jsonb check \(jsonb_typeof\(attributes\) = 'object'/,
    );
    // No column named after a property of one business (these would be attributes instead).
    const tables = sql.slice(sql.indexOf("create table public.products")).toLowerCase();
    for (const column of [
      "imei",
      "serial_number",
      "size",
      "color",
      "storage_gb",
      "weight_kg",
      "brand",
      "model",
    ]) {
      expect(tables, column).not.toMatch(new RegExp(`^\\s+${column}\\s`, "m"));
    }
  });
  it("no table is created for a single business category", () => {
    const created = [...sql.matchAll(/create table public\.(\w+)/g)].map((m) => m[1]);
    expect(created.sort()).toEqual([
      "catalog_attribute_defs",
      "catalog_categories",
      "catalog_units",
      "couriers",
      "product_variants",
      "products",
    ]);
  });
  it("every enum attribute of the seed has options, every number has sensible bounds", () => {
    for (const d of SEED_DEFS) {
      if (d.value_type === "enum")
        expect(d.constraints.options?.length, `${d.category}.${d.key}`).toBeGreaterThan(0);
      if (d.value_type === "integer")
        expect(d.constraints.min, `${d.category}.${d.key}`).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("registry and grants", () => {
  it("the new tables are classified", () => {
    const by = new Map(TABLES.map((t) => [t.name, t.kind]));
    for (const t of ["catalog_units", "catalog_categories", "catalog_attribute_defs", "couriers"])
      expect(by.get(`public.${t}`), t).toBe("reference");
    for (const t of ["products", "product_variants"])
      expect(by.get(`public.${t}`), t).toBe("tenant");
  });
  it("tenant catalog tables have no DELETE grant, no client grant, and RLS on", () => {
    for (const t of ["products", "product_variants"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security`);
      expect(sql).not.toMatch(new RegExp(`grant[^;]*delete[^;]*public\\.${t}`, "i"));
      expect(sql).not.toMatch(
        new RegExp(`grant[^;]*public\\.${t}[^;]*to[^;]*(authenticated|anon)`, "i"),
      );
    }
  });
  it("a variant can never point at a product of another shop (composite foreign key)", () => {
    expect(sql).toContain("foreign key (shop_id, product_id)");
    expect(sql).toContain("references public.products (shop_id, id)");
  });
  it("product routes ask for catalog.read or catalog.write and nothing else", () => {
    const mine = ROUTES.filter((r) => r.file === "products.ts");
    expect(mine).toHaveLength(7);
    for (const r of mine)
      expect(r.permission, `${r.method} ${r.path}`).toBe(
        r.method === "GET" ? "catalog.read" : "catalog.write",
      );
  });
  it("the catalog reference routes are user scope (signed in, no shop)", () => {
    for (const r of ROUTES.filter((x) => x.file === "catalog.ts")) expect(r.scope).toBe("user");
  });
});
