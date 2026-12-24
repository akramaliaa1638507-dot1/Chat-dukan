import { describe, expect, it } from "vitest";
import type { AttributeDef, ImportRow } from "@chatdukan/shared";
import { SEED_DEFS, SEED_UNITS } from "../../test-support/fake-catalog.js";
import { planImport } from "./import-plan.js";
import type { PlanInput } from "./import-plan.js";

// Written under the owner's testing policy (phase 14): NOT run. They state what the planner must do.
const defsFor = (category: string): AttributeDef[] =>
  SEED_DEFS.filter((d) => d.category === category).map(({ category: _c, ...d }) => d);
const units = new Map(SEED_UNITS.map((u) => [u.code, u]));
const base = (category: string, over: Partial<PlanInput> = {}): PlanInput => ({
  rows: [],
  defs: defsFor(category),
  category:
    category === "grocery"
      ? { default_unit: "kg", default_tracking: "none" }
      : { default_unit: "piece", default_tracking: "none" },
  units,
  currency: "PKR",
  strict: true,
  ...over,
});
const row = (n: number, cells: Record<string, string>): ImportRow => ({ row: n, cells });
const shirt = (n: number, size: string, extra: Record<string, string> = {}): ImportRow =>
  row(n, {
    product_name: "Shirt",
    variant_name: size,
    price: "1000",
    size,
    color: "Blue",
    brand: "Nike",
    ...extra,
  });

describe("grouping and conversion", () => {
  it("rows with the same product name (any case or spacing) become one product with several variants", () => {
    const p = planImport(
      base("clothing", {
        rows: [
          shirt(2, "M"),
          { ...shirt(3, "L"), cells: { ...shirt(3, "L").cells, product_name: " shirt " } },
        ],
      }),
    );
    expect(p.errors).toEqual([]);
    expect(p.accepted).toHaveLength(1);
    const prod = p.accepted[0]!;
    expect(prod.name).toBe("Shirt");
    expect(prod.attributes).toEqual({ brand: "Nike" });
    expect(prod.variants.map((v) => [v.name, v.price_minor, v.attributes])).toEqual([
      ["M", 100000, { size: "M", color: "Blue" }],
      ["L", 100000, { size: "L", color: "Blue" }],
    ]);
    expect(prod.rows).toEqual([2, 3]);
  });
  it("a single row without a variant name becomes the variant 'Standard'", () => {
    const p = planImport(
      base("general", { defs: [], rows: [row(2, { product_name: "Mug", price: "250.50" })] }),
    );
    expect(p.accepted[0]?.variants[0]).toMatchObject({
      name: "Standard",
      price_minor: 25050,
      unit_code: "piece",
      quantity_step: 1,
      min_quantity: 1,
    });
  });
  it("grocery: sold by weight, default unit kg, step and minimum in fractions", () => {
    const p = planImport(
      base("grocery", {
        rows: [
          row(2, {
            product_name: "Rice",
            price: "380",
            quantity_step: "0.25",
            min_quantity: "0.5",
            origin: "Punjab",
            shelf_life_days: "365",
          }),
        ],
      }),
    );
    expect(p.errors).toEqual([]);
    expect(p.accepted[0]?.variants[0]).toMatchObject({
      unit_code: "kg",
      quantity_step: 0.25,
      min_quantity: 0.5,
      attributes: { origin: "Punjab", shelf_life_days: 365 },
    });
  });
  it("the tracking of the category is kept (phones are tracked by serial number)", () => {
    const p = planImport(
      base("mobile_phones", {
        category: { default_unit: "piece", default_tracking: "serial" },
        rows: [
          row(2, {
            product_name: "A15",
            price: "65000",
            brand: "Samsung",
            model: "A15",
            storage_gb: "128",
            condition: "new",
          }),
        ],
      }),
    );
    expect(p.errors).toEqual([]);
    expect(p.accepted[0]?.variants[0]?.tracking).toBe("serial");
  });
});

describe("a product with any problem is rejected as a whole", () => {
  it("required attributes are enforced for products that will be offered, not for drafts", () => {
    const rows = [row(2, { product_name: "Shirt", price: "1000" })];
    const strict = planImport(base("clothing", { rows }));
    expect(strict.accepted).toHaveLength(0);
    expect(strict.rejected).toEqual([{ name: "Shirt", rows: [2] }]);
    expect(strict.errors.map((e) => e.column).sort()).toEqual(["color", "size"]);
    expect(planImport(base("clothing", { rows, strict: false })).accepted).toHaveLength(1);
  });
  it("a bad row rejects its product but not the other products", () => {
    const p = planImport(
      base("clothing", {
        rows: [
          shirt(2, "M"),
          shirt(3, "L", { price: "abc" }),
          row(4, { product_name: "Hat", price: "500", size: "S", color: "Red" }),
        ],
      }),
    );
    expect(p.accepted.map((x) => x.name)).toEqual(["Hat"]);
    expect(p.rejected).toEqual([{ name: "Shirt", rows: [2, 3] }]);
    expect(p.errors).toEqual([
      { row: 3, column: "price", code: "invalid_price", message: expect.any(String) },
    ]);
  });
  it("reports the typical row problems with a code and a column", () => {
    const codes = (rows: ImportRow[], over: Partial<PlanInput> = {}) =>
      planImport(base("general", { defs: [], rows, ...over })).errors.map(
        (e) => `${e.code}:${e.column ?? ""}`,
      );
    expect(codes([row(2, { price: "10" })])).toEqual(["missing_product_name:product_name"]);
    expect(codes([row(2, { product_name: "A" })])).toEqual(["missing_price:price"]);
    expect(codes([row(2, { product_name: "A", price: "10", sku: "bad sku" })])).toEqual([
      "invalid_sku:sku",
    ]);
    expect(codes([row(2, { product_name: "A", price: "10", quantity_step: "0" })])).toEqual([
      "invalid_quantity_step:quantity_step",
    ]);
    expect(codes([row(2, { product_name: "A", price: "10", color: "red" })])).toEqual([
      "unknown_column:color",
    ]);
    expect(codes([row(2, { product_name: "A", price: "10", unit: "furlong" })])).toEqual([
      "invalid_quantity:unit",
    ]);
    expect(codes([row(2, { product_name: "A", price: "10", quantity_step: "0.5" })])).toEqual([
      "invalid_quantity:quantity_step",
      "invalid_quantity:min_quantity",
    ]);
    expect(
      codes([
        row(2, { product_name: "A", variant_name: "x", price: "10" }),
        row(3, { product_name: "A", price: "10" }),
      ]),
    ).toEqual(["missing_variant_name:variant_name"]);
    expect(codes([row(2, { product_name: "x".repeat(201), price: "10" })])).toEqual([
      "invalid_product_name:product_name",
    ]);
  });
  it("later rows of a product may repeat product level values but not change them", () => {
    const p = planImport(
      base("clothing", { rows: [shirt(2, "M"), shirt(3, "L", { brand: "Adidas" })] }),
    );
    expect(p.accepted).toHaveLength(0);
    expect(p.errors).toEqual([
      { row: 3, column: "brand", code: "conflicting_product_value", message: expect.any(String) },
    ]);
  });
  it("more than 20 variants in one product is refused", () => {
    const rows = Array.from({ length: 21 }, (_, i) =>
      row(i + 2, { product_name: "Big", variant_name: `v${i}`, price: "1" }),
    );
    const p = planImport(base("general", { defs: [], rows }));
    expect(p.accepted).toHaveLength(0);
    expect(p.errors.map((e) => e.code)).toEqual(["too_many_variants"]);
  });
  it("a SKU used twice in the file rejects the later product only (case does not matter)", () => {
    const p = planImport(
      base("general", {
        defs: [],
        rows: [
          row(2, { product_name: "A", price: "1", sku: "X-1" }),
          row(3, { product_name: "B", price: "1", sku: "x-1" }),
        ],
      }),
    );
    expect(p.accepted.map((x) => x.name)).toEqual(["A"]);
    expect(p.errors).toEqual([
      { row: 3, column: "sku", code: "duplicate_sku_in_file", message: expect.any(String) },
    ]);
  });
});

describe("messages never repeat what was typed", () => {
  it("keeps cell values out of every problem", () => {
    const secret = "SECRET-VALUE-123";
    const p = planImport(
      base("clothing", {
        rows: [
          row(2, {
            product_name: secret,
            price: secret,
            size: secret,
            color: secret,
            sku: secret,
            quantity_step: secret,
            brand: secret,
          }),
        ],
      }),
    );
    expect(p.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(p.errors)).not.toContain(secret);
  });
});
