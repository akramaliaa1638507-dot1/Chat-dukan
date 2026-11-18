import { beforeEach, describe, expect, it } from "vitest";
import { publicCatalogPageSchema } from "@chatdukan/shared";
import type { PublicCatalogQuery } from "@chatdukan/shared";
import { HttpError } from "../../problem.js";
import { FakeCatalogPublishing } from "../../test-support/fake-public-catalog.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { createCatalogPageService, createPublicCatalogService, groupRows } from "./service.js";
import type { PublicRow } from "./repo.js";

const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";
const SAME_PRODUCT = "f0000000-0000-4000-8000-00000000000f";
const Q = (o: Partial<PublicCatalogQuery> = {}): PublicCatalogQuery => ({
  limit: 24,
  offset: 0,
  ...o,
});

let env: FakePrivacyEnv;
let fake: FakeCatalogPublishing;
let pages: ReturnType<typeof createPublicCatalogService>;
let admin: ReturnType<typeof createCatalogPageService>;

beforeEach(() => {
  env = new FakePrivacyEnv();
  fake = new FakeCatalogPublishing(env);
  pages = createPublicCatalogService({ tx: env.tx, repo: fake });
  admin = createCatalogPageService({ tx: env.tx, repo: fake });
  fake.seedShop(SHOP_A, "alpha-shop", { name: "Alpha", enabled: true });
  fake.seedShop(SHOP_B, "bravo-shop", { name: "Bravo", enabled: true });
});

const rejection = async (p: Promise<unknown>): Promise<HttpError> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    return e as HttpError;
  }
  throw new Error("expected a rejection");
};

describe("groupRows", () => {
  const row = (product: string, variant: string): PublicRow => ({
    product_id: product,
    product_name: `P ${product}`,
    description: null,
    category_key: "general",
    category_label: "General",
    variant_id: variant,
    variant_name: `V ${variant}`,
    price_minor: 100,
    unit_code: "piece",
    unit_name: "Piece",
    quantity_step: 1,
    min_quantity: 1,
    in_stock: true,
  });
  it("turns consecutive rows of one product into one product and keeps the order", () => {
    const grouped = groupRows([row("p1", "v1"), row("p1", "v2"), row("p2", "v3")]);
    expect(grouped.map((p) => [p.id, p.variants.map((v) => v.id)])).toEqual([
      ["p1", ["v1", "v2"]],
      ["p2", ["v3"]],
    ]);
  });
  it("gives nothing for no rows", () => {
    expect(groupRows([])).toEqual([]);
  });
});

describe("which shop answers", () => {
  it("answers for an active shop with the page on, using only its own products", async () => {
    fake.seedProduct(SHOP_A, SAME_PRODUCT, { name: "Alpha shirt" });
    fake.seedProduct(SHOP_B, SAME_PRODUCT, { name: "Bravo shirt" });
    const a = await pages.page("alpha-shop", Q());
    const b = await pages.page("bravo-shop", Q());
    expect(a.shop).toEqual({ name: "Alpha", slug: "alpha-shop", currency: "PKR", language: "ur" });
    expect(a.products.map((p) => p.name)).toEqual(["Alpha shirt"]);
    expect(b.products.map((p) => p.name)).toEqual(["Bravo shirt"]);
  });

  it("gives the SAME refusal for a malformed slug, an unknown slug, a page that is off and a shop that is not active", async () => {
    fake.seedShop("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "charlie-off", { enabled: false });
    fake.seedShop("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "delta-suspended", {
      enabled: true,
      status: "suspended",
    });
    fake.seedShop("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", "echo-setup", {
      enabled: true,
      status: "onboarding",
    });
    const errors = await Promise.all(
      [
        "Alpha-Shop",
        "a",
        "alpha shop",
        "alpha-shop%",
        "no-such-shop",
        "charlie-off",
        "delta-suspended",
        "echo-setup",
      ].map((s) => rejection(pages.page(s, Q()))),
    );
    for (const e of errors) {
      expect(e.status).toBe(404);
      expect(e.code).toBe("not_found");
      expect(e.message).toBe("Not found");
    }
    expect(new Set(errors.map((e) => `${e.status}|${e.code}|${e.title}|${e.message}`)).size).toBe(
      1,
    );
  });

  it("a shop that turns its page off is no longer found", async () => {
    await pages.page("alpha-shop", Q());
    await admin.set(USER, { id: SHOP_A }, { enabled: false });
    expect((await rejection(pages.page("alpha-shop", Q()))).status).toBe(404);
  });

  it("reads under no shop for the lookup, then under exactly the shop the lookup returned, and never as a person", async () => {
    fake.seedProduct(SHOP_A, SAME_PRODUCT);
    env.contexts.length = 0;
    await pages.page("alpha-shop", Q());
    expect(env.contexts).toEqual([
      { kind: "job", userId: null, shopId: null },
      { kind: "job", userId: null, shopId: SHOP_A },
    ]);
    env.contexts.length = 0;
    await rejection(pages.page("no-such-shop", Q()));
    expect(env.contexts).toEqual([{ kind: "job", userId: null, shopId: null }]); // no second transaction for a shop that is not found
    env.contexts.length = 0;
    await rejection(pages.page("Bad Slug!", Q()));
    expect(env.contexts).toEqual([]); // a malformed slug never reaches the database
  });

  it("writes nothing", async () => {
    fake.seedProduct(SHOP_A, SAME_PRODUCT);
    await pages.page("alpha-shop", Q());
    expect(env.audits).toHaveLength(0);
  });
});

describe("which products are shown", () => {
  it("shows active products with an active variant, and hides drafts, archived products, archived variants and empty products", async () => {
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000001", {
      name: "Offered",
      variants: [{ name: "M" }, { name: "Old", status: "archived" }],
    });
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000002", {
      name: "Draft",
      status: "draft",
    });
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000003", {
      name: "Archived",
      status: "archived",
    });
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000004", {
      name: "No active variant",
      variants: [{ status: "archived" }],
    });
    const page = await pages.page("alpha-shop", Q());
    expect(page.products.map((p) => p.name)).toEqual(["Offered"]);
    expect(page.products[0]?.variants.map((v) => v.name)).toEqual(["M"]);
    expect(page.total).toBe(1);
  });

  it("an empty shop answers an empty page, not an error", async () => {
    const page = await pages.page("alpha-shop", Q());
    expect(page).toMatchObject({ products: [], categories: [], total: 0 });
  });

  it("newest first, and the total counts products not variants", async () => {
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000001", {
      name: "Old",
      created_at: "2026-11-01T10:00:00.000Z",
      variants: [{}, {}, {}],
    });
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000002", {
      name: "New",
      created_at: "2026-11-05T10:00:00.000Z",
    });
    const page = await pages.page("alpha-shop", Q());
    expect(page.products.map((p) => p.name)).toEqual(["New", "Old"]);
    expect(page.total).toBe(2);
  });

  it("pages by product", async () => {
    for (let i = 1; i <= 5; i += 1)
      fake.seedProduct(SHOP_A, `10000000-0000-4000-8000-00000000000${i}`, {
        name: `P${i}`,
        created_at: `2026-11-0${i}T10:00:00.000Z`,
      });
    const first = await pages.page("alpha-shop", Q({ limit: 2, offset: 0 }));
    const second = await pages.page("alpha-shop", Q({ limit: 2, offset: 2 }));
    const last = await pages.page("alpha-shop", Q({ limit: 2, offset: 4 }));
    expect(first.products.map((p) => p.name)).toEqual(["P5", "P4"]);
    expect(second.products.map((p) => p.name)).toEqual(["P3", "P2"]);
    expect(last.products.map((p) => p.name)).toEqual(["P1"]);
    expect([first.total, second.total, last.total]).toEqual([5, 5, 5]);
    expect(first).toMatchObject({ limit: 2, offset: 0 });
  });

  it("filters by category and lists the categories on offer, with labels in the page language and English as the fallback", async () => {
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000001", {
      name: "Shirt",
      category_key: "clothing",
    });
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000002", {
      name: "Rice",
      category_key: "grocery",
    });
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000003", {
      name: "Draft cloth",
      category_key: "clothing",
      status: "draft",
    });
    const all = await pages.page("alpha-shop", Q());
    expect(all.categories.map((c) => c.key).sort()).toEqual(["clothing", "grocery"]);
    expect(all.products.find((p) => p.name === "Shirt")?.category_label).toBe("ملبوسات"); // the shop's language is ur
    const only = await pages.page("alpha-shop", Q({ category: "grocery" }));
    expect(only.products.map((p) => p.name)).toEqual(["Rice"]);
    expect(only.total).toBe(1);
    expect(only.categories).toHaveLength(2); // the filter list does not shrink to the chosen category
    expect((await pages.page("alpha-shop", Q({ category: "no_such_category" }))).products).toEqual(
      [],
    );

    fake.seedShop("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "charlie-fr", {
      name: "Charlie",
      language: "fr",
      enabled: true,
    });
    fake.seedProduct(
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      "10000000-0000-4000-8000-0000000000c1",
      { category_key: "clothing" },
    );
    expect((await pages.page("charlie-fr", Q())).products[0]?.category_label).toBe("Clothing");
  });
});

describe("in stock", () => {
  const stock = async (v: {
    on_hand?: number | null;
    reserved?: number;
    min_quantity?: number;
  }) => {
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000001", {
      variants: [
        {
          on_hand: v.on_hand === undefined ? null : v.on_hand,
          reserved: v.reserved ?? 0,
          min_quantity: v.min_quantity ?? 1,
        },
      ],
    });
    return (await pages.page("alpha-shop", Q())).products[0]?.variants[0]?.in_stock;
  };
  it("a variant nobody counted is not in stock", async () => {
    expect(await stock({ on_hand: null })).toBe(false);
  });
  it("is in stock when what is left reaches the minimum order", async () => {
    expect(await stock({ on_hand: 3 })).toBe(true);
  });
  it("what is held for orders is not for sale", async () => {
    expect(await stock({ on_hand: 3, reserved: 3 })).toBe(false);
  });
  it("one left with a minimum of one is still in stock", async () => {
    expect(await stock({ on_hand: 3, reserved: 2 })).toBe(true);
  });
  it("less than the minimum order counts as out of stock (0.2 kg left, minimum 0.25 kg)", async () => {
    expect(await stock({ on_hand: 0.2, min_quantity: 0.25 })).toBe(false);
  });
});

describe("what a visitor never sees", () => {
  const ALLOWED_KEYS = new Set([
    "shop",
    "name",
    "slug",
    "currency",
    "language",
    "categories",
    "key",
    "label",
    "products",
    "id",
    "description",
    "category_key",
    "category_label",
    "variants",
    "price_minor",
    "unit_code",
    "unit_name",
    "quantity_step",
    "min_quantity",
    "in_stock",
    "total",
    "limit",
    "offset",
  ]);
  const keysOf = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.flatMap(keysOf)
      : v && typeof v === "object"
        ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)])
        : [];

  it("the answer only has allow listed keys, and none of the planted private values", async () => {
    fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000001", {
      name: "Shirt",
      description: "Soft cotton",
      variants: [{ name: "M", on_hand: 7, reserved: 1 }],
    });
    const page = publicCatalogPageSchema.parse(await pages.page("alpha-shop", Q()));
    for (const k of keysOf(page)) expect(ALLOWED_KEYS.has(k), k).toBe(true);
    const text = JSON.stringify(page);
    for (const secret of [
      "SKU-SECRET",
      "SECRET-BRAND",
      SHOP_A,
      "99999999-9999-4999-8999-999999999999",
      "on_hand",
      "reserved",
      "available",
      "created",
      "status",
      "sku",
      "attributes",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("the schema drops an unknown field instead of passing it on (a new column cannot leak by accident)", () => {
    const leaky = {
      shop: { name: "A", slug: "alpha-shop", currency: "PKR", language: "ur", shop_id: SHOP_A },
      categories: [],
      total: 1,
      limit: 24,
      offset: 0,
      products: [
        {
          id: SAME_PRODUCT,
          name: "P",
          description: null,
          category_key: "general",
          category_label: "General",
          created_by: USER,
          variants: [
            {
              id: SAME_PRODUCT,
              name: "V",
              price_minor: 100,
              unit_code: "piece",
              unit_name: "Piece",
              quantity_step: 1,
              min_quantity: 1,
              in_stock: true,
              sku: "X",
              on_hand: 5,
            },
          ],
        },
      ],
    };
    const parsed = JSON.stringify(publicCatalogPageSchema.parse(leaky));
    for (const gone of ["shop_id", SHOP_A, "created_by", "sku", "on_hand"])
      expect(parsed, gone).not.toContain(gone);
  });
});

describe("the merchant switch", () => {
  it("is OFF until a person turns it on, and shows the slug and whether it can be turned on", async () => {
    fake.seedShop("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "charlie-new", {
      status: "onboarding",
      enabled: false,
    });
    expect(await admin.get(USER, { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" })).toEqual({
      enabled: false,
      slug: "charlie-new",
      can_enable: false,
    });
  });

  it("turns on and off, with one audit entry per real change", async () => {
    fake.shop(SHOP_A).enabled = false;
    expect(await admin.set(USER, { id: SHOP_A }, { enabled: true }, "req-1")).toEqual({
      enabled: true,
      slug: "alpha-shop",
      can_enable: true,
    });
    expect(env.audits.map((a) => [a.action, a.shop_id, a.actor_id, a.before, a.after])).toEqual([
      ["catalog_page.enable", SHOP_A, USER, { enabled: false }, { enabled: true }],
    ]);
    await admin.set(USER, { id: SHOP_A }, { enabled: false });
    expect(env.audits.map((a) => a.action)).toEqual([
      "catalog_page.enable",
      "catalog_page.disable",
    ]);
  });

  it("the same request again changes nothing and writes no second audit entry", async () => {
    fake.shop(SHOP_A).enabled = false;
    await admin.set(USER, { id: SHOP_A }, { enabled: true });
    await admin.set(USER, { id: SHOP_A }, { enabled: true });
    expect(env.audits).toHaveLength(1);
    await admin.set(USER, { id: SHOP_A }, { enabled: false });
    await admin.set(USER, { id: SHOP_A }, { enabled: false });
    expect(env.audits).toHaveLength(2);
  });

  it("refuses to turn on a shop that is still in setup or not active (409 shop_not_active), but always allows turning off", async () => {
    const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    fake.seedShop(C, "charlie-new", { status: "onboarding", enabled: false });
    const e = await rejection(admin.set(USER, { id: C }, { enabled: true }));
    expect([e.status, e.code]).toEqual([409, "shop_not_active"]);
    expect(env.audits).toHaveLength(0);
    expect(fake.shop(C).enabled).toBe(false);

    fake.shop(SHOP_A).status = "suspended";
    expect((await admin.set(USER, { id: SHOP_A }, { enabled: false })).enabled).toBe(false);
  });

  it("fails closed: when the audit entry cannot be written the page does not change", async () => {
    fake.shop(SHOP_A).enabled = false;
    env.failAudit = true;
    await expect(admin.set(USER, { id: SHOP_A }, { enabled: true })).rejects.toThrow(
      "audit write failed",
    );
    expect(fake.shop(SHOP_A).enabled).toBe(false);
    expect(env.audits).toHaveLength(0);
  });

  it("the switch of one shop never touches another shop", async () => {
    fake.shop(SHOP_A).enabled = false;
    await admin.set(USER, { id: SHOP_A }, { enabled: true });
    expect(fake.shop(SHOP_B).enabled).toBe(true); // unchanged from the setup
    expect(env.contexts.at(-1)).toMatchObject({ kind: "shop", userId: USER, shopId: SHOP_A });
  });
});
