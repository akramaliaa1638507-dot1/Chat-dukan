import { describe, expect, it } from "vitest";
import {
  PUBLIC_CATALOG_LIMITS,
  SHOP_SLUG_PATTERN,
  catalogPageStateSchema,
  publicCatalogPageSchema,
  publicCatalogQuerySchema,
  publicVariantSchema,
  setCatalogPageRequestSchema,
} from "./public-catalog.js";

describe("publicCatalogQuerySchema", () => {
  it("has defaults", () => {
    expect(publicCatalogQuerySchema.parse({})).toEqual({
      limit: PUBLIC_CATALOG_LIMITS.pageSize,
      offset: 0,
    });
  });
  it("reads numbers from a query string and keeps a category", () => {
    expect(
      publicCatalogQuerySchema.parse({ limit: "10", offset: "20", category: "grocery" }),
    ).toEqual({ limit: 10, offset: 20, category: "grocery" });
  });
  it("refuses out of range values, a bad category and any unknown parameter (a shop id too)", () => {
    for (const bad of [
      { limit: "0" },
      { limit: "49" },
      { offset: "-1" },
      { offset: "10001" },
      { limit: "x" },
      { category: "A B" },
      { category: "x" },
      { shop_id: "1" },
      { shopId: "1" },
    ]) {
      expect(publicCatalogQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("SHOP_SLUG_PATTERN", () => {
  it("accepts a slug and refuses anything else", () => {
    for (const ok of ["alpha-store", "ali-electronics-4f2a9c", "a1b"])
      expect(SHOP_SLUG_PATTERN.test(ok), ok).toBe(true);
    for (const bad of [
      "",
      "a",
      "ab",
      "-ab",
      "ab-",
      "Ab-c",
      "ab c",
      "ab_c",
      "ab%",
      "a".repeat(49),
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/x",
    ])
      expect(SHOP_SLUG_PATTERN.test(bad), bad).toBe(false);
  });
});

describe("the answer", () => {
  const variant = {
    id: "a0000000-0000-4000-8000-000000000001",
    name: "M",
    price_minor: 100,
    unit_code: "piece",
    unit_name: "Piece",
    quantity_step: 1,
    min_quantity: 1,
    in_stock: true,
  };
  it("has exactly these variant fields (an allow list: changing it is a decision, not an accident)", () => {
    expect(Object.keys(publicVariantSchema.shape).sort()).toEqual([
      "id",
      "in_stock",
      "min_quantity",
      "name",
      "price_minor",
      "quantity_step",
      "unit_code",
      "unit_name",
    ]);
  });
  it("drops unknown fields", () => {
    const parsed = publicVariantSchema.parse({ ...variant, sku: "X", on_hand: 5, reserved: 1 });
    expect(parsed).toEqual(variant);
  });
  it("needs at least one variant per product and a positive price", () => {
    const page = {
      shop: { name: "A", slug: "alpha", currency: "PKR", language: "ur" },
      categories: [],
      total: 1,
      limit: 24,
      offset: 0,
    };
    const product = {
      id: variant.id,
      name: "P",
      description: null,
      category_key: "general",
      category_label: "General",
    };
    expect(
      publicCatalogPageSchema.safeParse({ ...page, products: [{ ...product, variants: [] }] })
        .success,
    ).toBe(false);
    expect(
      publicCatalogPageSchema.safeParse({
        ...page,
        products: [{ ...product, variants: [{ ...variant, price_minor: 0 }] }],
      }).success,
    ).toBe(false);
    expect(
      publicCatalogPageSchema.safeParse({
        ...page,
        products: [{ ...product, variants: [variant] }],
      }).success,
    ).toBe(true);
  });
});

describe("the merchant switch", () => {
  it("state and request", () => {
    expect(
      catalogPageStateSchema.parse({ enabled: false, slug: "alpha", can_enable: true }),
    ).toEqual({ enabled: false, slug: "alpha", can_enable: true });
    expect(setCatalogPageRequestSchema.safeParse({ enabled: true }).success).toBe(true);
    for (const bad of [{}, { enabled: "true" }, { enabled: true, shop_id: "x" }])
      expect(setCatalogPageRequestSchema.safeParse(bad).success).toBe(false);
  });
});
