import { beforeEach, describe, expect, it } from "vitest";
import type { ImportProductsRequest, ImportRow } from "@chatdukan/shared";
import { HttpError } from "../../problem.js";
import {
  FakeCatalogRegistry,
  FakeCatalogRepo,
  FakeImportBatchRepo,
} from "../../test-support/fake-catalog.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { createCatalogImportService } from "./import-service.js";
import { createCatalogService } from "./service.js";
import type { CatalogShop } from "./service.js";

// Written under the owner's testing policy (phase 14): NOT run. They state what the import service must do.
const SHOP: CatalogShop = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", currency: "PKR" };
const OTHER: CatalogShop = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", currency: "PKR" };
const USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const IMPORT_ID = "11111111-1111-4111-8111-111111111111";

let env: FakePrivacyEnv;
let repo: FakeCatalogRepo;
let registry: FakeCatalogRegistry;
let batches: FakeImportBatchRepo;
beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeCatalogRepo(env);
  registry = new FakeCatalogRegistry();
  batches = new FakeImportBatchRepo(env);
});
const importer = () => createCatalogImportService({ tx: env.tx, repo, registry, batches });
const catalog = () => createCatalogService({ tx: env.tx, repo, registry });

const row = (n: number, cells: Record<string, string>): ImportRow => ({ row: n, cells });
const req = (
  rows: ImportRow[],
  over: Partial<ImportProductsRequest> = {},
): ImportProductsRequest => ({
  import_id: IMPORT_ID,
  batch_no: 1,
  dry_run: false,
  source: "csv",
  file_name: "products.csv",
  rows,
  ...over,
});
const mug = (n: number, name = "Mug", extra: Record<string, string> = {}) =>
  row(n, { product_name: name, price: "800", ...extra });

async function failure(p: Promise<unknown>): Promise<{ code: string; paths: string[] }> {
  try {
    await p;
    return { code: "no error", paths: [] };
  } catch (err) {
    if (err instanceof HttpError)
      return { code: err.code, paths: (err.errors ?? []).map((e) => e.path) };
    return { code: String(err), paths: [] };
  }
}
const productCount = async (shop: CatalogShop = SHOP) =>
  (await catalog().list(USER, shop, { limit: 100, offset: 0 })).total;

describe("check only (dry run)", () => {
  it("answers what would happen and writes nothing: no product, no batch record, no audit", async () => {
    const r = await importer().run(USER, SHOP, req([mug(2), mug(3, "Plate")], { dry_run: true }));
    expect(r.dry_run).toBe(true);
    expect(r.totals).toEqual({
      rows_received: 2,
      products_accepted: 2,
      variants_accepted: 2,
      products_rejected: 0,
      rows_rejected: 0,
    });
    expect(r.products.map((p) => p.outcome)).toEqual(["would_create", "would_create"]);
    expect(await productCount()).toBe(0);
    expect(batches.count()).toBe(0);
    expect(env.audits).toHaveLength(0);
  });
});

describe("import", () => {
  it("creates products and variants, stores the batch record and one audit entry", async () => {
    const r = await importer().run(
      USER,
      SHOP,
      req([
        mug(2, "Mug", { variant_name: "Small" }),
        row(3, { product_name: "Mug", variant_name: "Large", price: "1200" }),
        mug(4, "Plate"),
      ]),
    );
    expect(r.replayed).toBe(false);
    expect(r.totals).toMatchObject({
      products_accepted: 2,
      variants_accepted: 3,
      products_rejected: 0,
    });
    expect(
      r.products.every((p) => p.outcome === "created" && typeof p.product_id === "string"),
    ).toBe(true);
    const page = await catalog().list(USER, SHOP, { limit: 100, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.products.find((p) => p.name === "Mug")).toMatchObject({
      active_variant_count: 2,
      price_min_minor: 80000,
      price_max_minor: 120000,
      currency: "PKR",
    });
    expect(batches.count()).toBe(1);
    expect(env.audits.map((a) => a.action)).toEqual(["product.import"]);
    expect(env.audits[0]?.entity_id).toBe(IMPORT_ID);
  });

  it("sending the same batch again returns the stored answer and creates nothing", async () => {
    const first = await importer().run(USER, SHOP, req([mug(2), mug(3, "Plate")]));
    const again = await importer().run(USER, SHOP, req([mug(2), mug(3, "Plate")]));
    expect(again.replayed).toBe(true);
    expect(again.totals).toEqual(first.totals);
    expect(await productCount()).toBe(2);
    expect(batches.count()).toBe(1);
    expect(env.audits).toHaveLength(1);
  });

  it("a second batch of the same file is a new batch", async () => {
    await importer().run(USER, SHOP, req([mug(2)]));
    const r = await importer().run(USER, SHOP, req([mug(3, "Plate")], { batch_no: 2 }));
    expect(r.replayed).toBe(false);
    expect(await productCount()).toBe(2);
  });

  it("two requests racing for the same batch: the later one fails cleanly and creates nothing", async () => {
    await importer().run(USER, SHOP, req([mug(2)]));
    batches.hideNextLookup = true; // the second request did not see the record yet
    expect((await failure(importer().run(USER, SHOP, req([mug(2)])))).code).toBe(
      "import_batch_in_progress",
    );
    expect(await productCount()).toBe(1);
  });

  it("keeps the good products and reports the bad ones, with the row numbers of the file", async () => {
    const r = await importer().run(
      USER,
      SHOP,
      req([mug(2), row(3, { product_name: "Broken", price: "abc" }), mug(4, "Plate")]),
    );
    expect(r.totals).toEqual({
      rows_received: 3,
      products_accepted: 2,
      variants_accepted: 2,
      products_rejected: 1,
      rows_rejected: 1,
    });
    expect(r.errors).toEqual([
      { row: 3, column: "price", code: "invalid_price", message: expect.any(String) },
    ]);
    expect(r.products.find((p) => p.name === "Broken")?.outcome).toBe("rejected");
    expect(await productCount()).toBe(2);
  });

  it("a batch with only bad rows is still recorded, so a retry answers the same", async () => {
    await importer().run(USER, SHOP, req([row(2, { product_name: "Broken", price: "abc" })]));
    expect(batches.count()).toBe(1);
    const again = await importer().run(
      USER,
      SHOP,
      req([row(2, { product_name: "Broken", price: "abc" })]),
    );
    expect(again.replayed).toBe(true);
    expect(again.errors).toHaveLength(1);
  });

  it("a SKU that already exists in the shop rejects that product (any case), another shop may use it", async () => {
    await catalog().create(USER, SHOP, {
      name: "Old",
      variants: [{ name: "s", sku: "EXIST-1", price_minor: 100 }],
    });
    const r = await importer().run(
      USER,
      SHOP,
      req([mug(2, "New", { sku: "exist-1" }), mug(3, "Other", { sku: "OK-1" })]),
    );
    expect(r.errors).toEqual([
      { row: 2, column: "sku", code: "sku_exists", message: expect.any(String) },
    ]);
    expect(r.totals.products_accepted).toBe(1);
    const other = await importer().run(
      USER,
      OTHER,
      req([mug(2, "New", { sku: "exist-1" })], {
        import_id: "22222222-2222-4222-8222-222222222222",
      }),
    );
    expect(other.totals.products_accepted).toBe(1);
  });

  it("a category that does not exist is refused before anything is written", async () => {
    expect(
      (await failure(importer().run(USER, SHOP, req([mug(2)], { category_key: "spaceships" }))))
        .paths,
    ).toEqual(["category_key"]);
    expect(batches.count()).toBe(0);
  });

  it("category attributes are enforced for offered products; drafts may be incomplete", async () => {
    const rows = [row(2, { product_name: "Shirt", price: "1000" })];
    const strict = await importer().run(USER, SHOP, req(rows, { category_key: "clothing" }));
    expect(strict.totals.products_rejected).toBe(1);
    const draft = await importer().run(
      USER,
      SHOP,
      req(rows, { category_key: "clothing", status: "draft", batch_no: 2 }),
    );
    expect(draft.totals.products_accepted).toBe(1);
    expect(
      (await catalog().list(USER, SHOP, { status: "draft", limit: 10, offset: 0 })).total,
    ).toBe(1);
  });

  it("the product limit rejects the extra products instead of dropping them silently", async () => {
    for (let i = 0; i < 4999; i += 1)
      repo.seed(
        SHOP.id,
        `00000000-0000-4000-8000-${String(900000 + i).padStart(12, "0")}`,
        `P${i}`,
      );
    const r = await importer().run(USER, SHOP, req([mug(2, "A"), mug(3, "B"), mug(4, "C")]));
    expect(r.totals).toMatchObject({ products_accepted: 1, products_rejected: 2 });
    expect(r.errors.map((e) => e.code)).toEqual(["product_limit", "product_limit"]);
  });

  it("keeps at most 100 problems and says it cut the list", async () => {
    const bad = Array.from({ length: 150 }, (_, i) =>
      row(i + 2, { product_name: `P${i}`, price: "abc" }),
    );
    const r = await importer().run(USER, SHOP, req(bad));
    expect(r.errors).toHaveLength(100);
    expect(r.errors_truncated).toBe(true);
    expect(r.totals.products_rejected).toBe(150);
  });

  it("all or nothing: if the audit entry cannot be written, no product and no batch record stay", async () => {
    env.failAudit = true;
    await expect(importer().run(USER, SHOP, req([mug(2)]))).rejects.toThrow();
    expect(await productCount()).toBe(0);
    expect(batches.count()).toBe(0);
  });

  it("runs in the shop of the person and never in another shop", async () => {
    await importer().run(USER, SHOP, req([mug(2)]));
    expect(env.contexts.every((c) => c.shopId === SHOP.id)).toBe(true);
    expect(await productCount(OTHER)).toBe(0);
  });
});
