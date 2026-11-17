import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakeCatalogRegistry, FakeCatalogRepo } from "../../test-support/fake-catalog.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import {
  checkQuantityRules,
  createCatalogRegistryService,
  createCatalogService,
} from "./service.js";
import type { CatalogShop } from "./service.js";

const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const shopA: CatalogShop = { id: SHOP_A, currency: "PKR" };
const shopB: CatalogShop = { id: SHOP_B, currency: "PKR" };

let env: FakePrivacyEnv;
let repo: FakeCatalogRepo;
let registry: FakeCatalogRegistry;
beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeCatalogRepo(env);
  registry = new FakeCatalogRegistry();
});
const svc = () => createCatalogService({ tx: env.tx, repo, registry });

async function fail(p: Promise<unknown>): Promise<{ code: string; paths: string[] }> {
  try {
    await p;
    return { code: "no error", paths: [] };
  } catch (err) {
    if (err instanceof HttpError)
      return { code: err.code, paths: (err.errors ?? []).map((e) => e.path) };
    return { code: String(err), paths: [] };
  }
}

const shirt = (over: Record<string, unknown> = {}) => ({
  name: "Cotton shirt",
  category_key: "clothing",
  variants: [
    {
      name: "M / Blue",
      sku: "SHIRT-M-BLUE",
      price_minor: 250000,
      attributes: { size: "M", color: "Blue" },
    },
  ],
  ...over,
});

describe("create", () => {
  it("creates a general product with one variant and the shop currency", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "Standard", price_minor: 80000 }],
    });
    expect(p.category_key).toBe("general");
    expect(p.status).toBe("active");
    expect(p.variants).toHaveLength(1);
    expect(p.variants[0]).toMatchObject({
      currency: "PKR",
      unit_code: "piece",
      quantity_step: 1,
      min_quantity: 1,
      tracking: "none",
      position: 0,
      status: "active",
    });
    expect(env.audits.map((a) => a.action)).toEqual(["product.create"]);
    expect(env.contexts[0]).toEqual({ kind: "shop", userId: USER, shopId: SHOP_A });
  });

  it("clothing: attributes are checked against the category definitions (rule A)", async () => {
    const ok = await svc().create(USER, shopA, shirt());
    expect(ok.variants[0]?.attributes).toEqual({ size: "M", color: "Blue" });
    const bad = await fail(
      svc().create(
        USER,
        shopA,
        shirt({
          variants: [
            { name: "x", price_minor: 1000, attributes: { size: "XXXL", fabric: "wool" } },
          ],
        }),
      ),
    );
    expect(bad.code).toBe("validation_error");
    expect(bad.paths.sort()).toEqual(
      ["variants.0.attributes.fabric", "variants.0.attributes.size"]
        .concat(["variants.0.attributes.color"])
        .sort(),
    );
  });

  it("a draft may be incomplete, an active product may not", async () => {
    const draft = await svc().create(
      USER,
      shopA,
      shirt({ status: "draft", variants: [{ name: "x", price_minor: 1000 }] }),
    );
    expect(draft.status).toBe("draft");
    expect(
      (
        await fail(
          svc().create(USER, shopA, shirt({ variants: [{ name: "x", price_minor: 1000 }] })),
        )
      ).code,
    ).toBe("validation_error");
  });

  it("mobile phones: serial tracking comes from the category, IMEI style units are tracked per unit later (phase 15)", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Galaxy A15",
      category_key: "mobile_phones",
      attributes: { brand: "Samsung", model: "A15" },
      variants: [
        { name: "128 GB", price_minor: 6500000, attributes: { storage_gb: 128, condition: "new" } },
      ],
    });
    expect(p.variants[0]?.tracking).toBe("serial");
  });

  it("grocery: sold by weight in fractions, default unit kg, step 0.25", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Basmati rice",
      category_key: "grocery",
      variants: [
        {
          name: "Loose",
          price_minor: 38000,
          quantity_step: 0.25,
          min_quantity: 0.5,
          attributes: { origin: "Punjab" },
        },
      ],
    });
    expect(p.variants[0]).toMatchObject({
      unit_code: "kg",
      quantity_step: 0.25,
      min_quantity: 0.5,
    });
  });

  it("pieces cannot be sold in fractions, and the minimum must be a multiple of the step", async () => {
    expect(
      (
        await fail(
          svc().create(USER, shopA, {
            name: "Mug",
            variants: [{ name: "s", price_minor: 1000, quantity_step: 0.5 }],
          }),
        )
      ).paths,
    ).toContain("variants.0.quantity_step");
    expect(
      (
        await fail(
          svc().create(USER, shopA, {
            name: "Rice",
            category_key: "grocery",
            variants: [{ name: "s", price_minor: 1000, quantity_step: 0.25, min_quantity: 0.3 }],
          }),
        )
      ).paths,
    ).toContain("variants.0.min_quantity");
    expect(
      (
        await fail(
          svc().create(USER, shopA, {
            name: "Mug",
            variants: [{ name: "s", price_minor: 1000, unit_code: "furlong" }],
          }),
        )
      ).paths,
    ).toContain("variants.0.unit_code");
  });

  it("refuses an unknown or disabled category", async () => {
    expect(
      (
        await fail(
          svc().create(USER, shopA, {
            name: "x",
            category_key: "spaceships",
            variants: [{ name: "s", price_minor: 1 }],
          }),
        )
      ).paths,
    ).toEqual(["category_key"]);
    registry.categories.push({
      key: "retired",
      parent_key: null,
      labels: { en: "Retired" },
      default_unit: "piece",
      default_tracking: "none",
      status: "disabled",
    });
    expect(
      (
        await fail(
          svc().create(USER, shopA, {
            name: "x",
            category_key: "retired",
            variants: [{ name: "s", price_minor: 1 }],
          }),
        )
      ).code,
    ).toBe("validation_error");
  });

  it("a category added as DATA works at once, with inherited attributes, and no code or table changes", async () => {
    registry.categories.push({
      key: "sofas",
      parent_key: "general",
      labels: { en: "Sofas" },
      default_unit: "piece",
      default_tracking: "none",
      status: "active",
    });
    registry.defs.push({
      category: "sofas",
      key: "seats",
      level: "variant",
      value_type: "integer",
      required: true,
      constraints: { min: 1, max: 12 },
      position: 1,
      labels: { en: "Seats" },
    });
    registry.defs.push({
      category: "general",
      key: "warranty_months",
      level: "product",
      value_type: "integer",
      required: false,
      constraints: { min: 0, max: 120 },
      position: 1,
      labels: { en: "Warranty" },
    });
    const p = await svc().create(USER, shopA, {
      name: "Corner sofa",
      category_key: "sofas",
      attributes: { warranty_months: 24 },
      variants: [{ name: "5 seats", price_minor: 9000000, attributes: { seats: 5 } }],
    });
    expect(p.attributes).toEqual({ warranty_months: 24 });
    expect(
      (
        await fail(
          svc().create(USER, shopA, {
            name: "Bad",
            category_key: "sofas",
            variants: [{ name: "x", price_minor: 1 }],
          }),
        )
      ).paths,
    ).toEqual(["variants.0.attributes.seats"]);
  });

  it("a SKU is unique in a shop ignoring case, but another shop may use it", async () => {
    await svc().create(USER, shopA, shirt());
    expect(
      (
        await fail(
          svc().create(
            USER,
            shopA,
            shirt({
              name: "Other",
              variants: [
                {
                  name: "x",
                  sku: "shirt-m-blue",
                  price_minor: 1000,
                  attributes: { size: "S", color: "Red" },
                },
              ],
            }),
          ),
        )
      ).code,
    ).toBe("sku_taken");
    await svc().create(USER, shopB, shirt());
    expect(
      (
        await fail(
          svc().create(USER, shopA, {
            name: "Two",
            variants: [
              { name: "a", sku: "X1", price_minor: 1 },
              { name: "b", sku: "x1", price_minor: 1 },
            ],
          }),
        )
      ).code,
    ).toBe("validation_error");
  });

  it("a failed audit write cancels the product (fail closed)", async () => {
    env.failAudit = true;
    await expect(
      svc().create(USER, shopA, { name: "Mug", variants: [{ name: "s", price_minor: 1000 }] }),
    ).rejects.toThrow();
    expect((await svc().list(USER, shopA, { limit: 50, offset: 0 })).total).toBe(0);
  });
});

describe("read and list", () => {
  it("lists only the products of the shop, with price range of active variants", async () => {
    await svc().create(USER, shopA, {
      name: "Mug",
      variants: [
        { name: "s", price_minor: 1000 },
        { name: "l", price_minor: 3000 },
      ],
    });
    await svc().create(USER, shopB, { name: "Plate", variants: [{ name: "s", price_minor: 500 }] });
    const page = await svc().list(USER, shopA, { limit: 50, offset: 0 });
    expect(page.total).toBe(1);
    expect(page.products[0]).toMatchObject({
      name: "Mug",
      active_variant_count: 2,
      price_min_minor: 1000,
      price_max_minor: 3000,
      currency: "PKR",
    });
  });
  it("answers 404 for a product of another shop", async () => {
    const p = await svc().create(USER, shopB, {
      name: "Plate",
      variants: [{ name: "s", price_minor: 500 }],
    });
    expect((await fail(svc().get(USER, shopA, p.id))).code).toBe("product_not_found");
    expect((await fail(svc().update(USER, shopA, p.id, { name: "Hijack" }))).code).toBe(
      "product_not_found",
    );
    expect(
      (await fail(svc().addVariant(USER, shopA, p.id, { name: "x", price_minor: 1 }))).code,
    ).toBe("product_not_found");
  });
});

describe("update product", () => {
  it("renames, audits only the changed fields", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    const u = await svc().update(USER, shopA, p.id, { name: "Big mug" });
    expect(u.name).toBe("Big mug");
    const a = env.audits.at(-1);
    expect(a?.action).toBe("product.update");
    expect(Object.keys((a?.before ?? {}) as object)).toEqual(["name"]);
  });
  it("the category can change only while the product is a draft", async () => {
    const d = await svc().create(USER, shopA, {
      name: "Thing",
      status: "draft",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    expect((await svc().update(USER, shopA, d.id, { category_key: "grocery" })).category_key).toBe(
      "grocery",
    );
    const a = await svc().create(USER, shopA, {
      name: "Live",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    expect((await fail(svc().update(USER, shopA, a.id, { category_key: "grocery" }))).code).toBe(
      "category_locked",
    );
  });
  it("a draft becomes active only when its attributes are complete", async () => {
    const d = await svc().create(
      USER,
      shopA,
      shirt({ status: "draft", variants: [{ name: "x", price_minor: 1000 }] }),
    );
    expect((await fail(svc().update(USER, shopA, d.id, { status: "active" }))).code).toBe(
      "validation_error",
    );
    const v = d.variants[0]!;
    await svc().updateVariant(USER, shopA, d.id, v.id, { attributes: { size: "L", color: "Red" } });
    expect((await svc().update(USER, shopA, d.id, { status: "active" })).status).toBe("active");
  });
  it("archive and restore keep the variants", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    expect((await svc().update(USER, shopA, p.id, { status: "archived" })).variants).toHaveLength(
      1,
    );
    expect((await svc().update(USER, shopA, p.id, { status: "active" })).status).toBe("active");
  });
});

describe("variants", () => {
  it("adds a variant with the next position", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    const u = await svc().addVariant(USER, shopA, p.id, { name: "l", price_minor: 2000 });
    expect(u.variants.map((v) => v.position)).toEqual([0, 1]);
    expect(env.audits.at(-1)?.action).toBe("product.variant.add");
  });
  it("refuses a new variant on an archived product", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    await svc().update(USER, shopA, p.id, { status: "archived" });
    expect(
      (await fail(svc().addVariant(USER, shopA, p.id, { name: "l", price_minor: 1 }))).code,
    ).toBe("product_archived");
  });
  it("changes the price and audits before and after", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    const u = await svc().updateVariant(USER, shopA, p.id, p.variants[0]!.id, {
      price_minor: 1500,
    });
    expect(u.variants[0]?.price_minor).toBe(1500);
    const a = env.audits.at(-1);
    expect(a?.before).toMatchObject({ price_minor: 1000 });
    expect(a?.after).toMatchObject({ price_minor: 1500 });
  });
  it("the last active variant of an offered product cannot be archived", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    expect(
      (
        await fail(
          svc().updateVariant(USER, shopA, p.id, p.variants[0]!.id, { status: "archived" }),
        )
      ).code,
    ).toBe("last_variant");
    const two = await svc().addVariant(USER, shopA, p.id, { name: "l", price_minor: 2000 });
    expect(
      (
        await svc().updateVariant(USER, shopA, p.id, p.variants[0]!.id, { status: "archived" })
      ).variants.find((v) => v.id === p.variants[0]!.id)?.status,
    ).toBe("archived");
    expect(two.variants).toHaveLength(2);
  });
  it("a SKU taken by another variant is refused, the own SKU is fine", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [
        { name: "s", sku: "A1", price_minor: 1000 },
        { name: "l", sku: "A2", price_minor: 2000 },
      ],
    });
    expect(
      (await fail(svc().updateVariant(USER, shopA, p.id, p.variants[1]!.id, { sku: "a1" }))).code,
    ).toBe("sku_taken");
    expect(
      (
        await svc().updateVariant(USER, shopA, p.id, p.variants[0]!.id, {
          sku: "A1",
          price_minor: 1100,
        })
      ).variants[0]?.price_minor,
    ).toBe(1100);
  });
  it("a variant id of another product is 404", async () => {
    const a = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    const b = await svc().create(USER, shopA, {
      name: "Plate",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    expect(
      (await fail(svc().updateVariant(USER, shopA, a.id, b.variants[0]!.id, { price_minor: 5 })))
        .code,
    ).toBe("variant_not_found");
  });
  it("switching a variant to a fraction unit is checked with the unit rules", async () => {
    const p = await svc().create(USER, shopA, {
      name: "Mug",
      variants: [{ name: "s", price_minor: 1000 }],
    });
    expect(
      (
        await fail(
          svc().updateVariant(USER, shopA, p.id, p.variants[0]!.id, { quantity_step: 0.5 }),
        )
      ).paths,
    ).toContain("quantity_step");
    const u = await svc().updateVariant(USER, shopA, p.id, p.variants[0]!.id, {
      unit_code: "kg",
      quantity_step: 0.5,
      min_quantity: 0.5,
    });
    expect(u.variants[0]).toMatchObject({ unit_code: "kg", quantity_step: 0.5 });
  });
});

describe("checkQuantityRules", () => {
  it("is exact with fractions (no floating point surprises)", () => {
    const kg = { code: "kg", kind: "weight" as const, allows_fraction: true, name: "Kilogram" };
    expect(checkQuantityRules(kg, 0.1, 0.3)).toEqual([]);
    expect(checkQuantityRules(kg, 0.25, 0.3)).toHaveLength(1);
  });
});

describe("registry service", () => {
  it("lists categories without internal status, and one category with inherited definitions", async () => {
    const reg = createCatalogRegistryService({ tx: env.tx, registry });
    const list = await reg.categories(USER, { limit: 50, offset: 0 });
    expect(list.total).toBe(4);
    expect(Object.keys(list.categories[0] as object).sort()).toEqual([
      "default_tracking",
      "default_unit",
      "key",
      "labels",
      "parent_key",
    ]);
    const c = await reg.category(USER, "mobile_phones");
    expect(c.attributes.filter((a) => a.level === "product").map((a) => a.key)).toEqual([
      "brand",
      "model",
    ]);
    expect(c.attributes.filter((a) => a.level === "variant").map((a) => a.key)).toEqual([
      "storage_gb",
      "color",
      "condition",
    ]);
    expect((await fail(reg.category(USER, "nope"))).code).toBe("category_not_found");
    expect((await reg.units(USER)).some((u) => u.code === "kg" && u.allows_fraction)).toBe(true);
  });
});
