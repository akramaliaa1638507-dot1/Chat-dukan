import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  categoryDetailSchema,
  categoryListSchema,
  importResultSchema,
  problemSchema,
  productPageSchema,
  productSchema,
  unitListSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createCatalogImportService } from "../modules/catalog/import-service.js";
import { createCatalogRegistryService, createCatalogService } from "../modules/catalog/service.js";
import {
  FakeCatalogRegistry,
  FakeCatalogRepo,
  FakeImportBatchRepo,
} from "../test-support/fake-catalog.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222"; // shop.read only
const READER = "44444444-4444-4444-8444-444444444444"; // catalog.read only
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let env: FakePrivacyEnv;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  verifier = createJwksVerifier({ getKey: createLocalJWKSet({ keys: [jwk] }), issuer: ISSUER });
  sign = (sub) =>
    new SignJWT({ role: "authenticated", email: "a@example.com" })
      .setProtectedHeader({ alg: "ES256", kid: "k1" })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience("authenticated")
      .setExpirationTime("5m")
      .setSubject(sub)
      .sign(privateKey);
});

beforeEach(() => {
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(STAFF, shop, "staff", ["shop.read"]);
  ids.addMembership(READER, shop, "staff", ["shop.read", "catalog.read"]);
  env = new FakePrivacyEnv();
  const repo = new FakeCatalogRepo(env);
  const registry = new FakeCatalogRegistry();
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    catalogService: createCatalogService({ tx: env.tx, repo, registry }),
    catalogRegistryService: createCatalogRegistryService({ tx: env.tx, registry }),
    catalogImportService: createCatalogImportService({
      tx: env.tx,
      repo,
      registry,
      batches: new FakeImportBatchRepo(env),
    }),
  });
});

const base = `/v1/shops/${SHOP}/products`;
const as = async (user: string, method: "get" | "post" | "patch", path: string, body?: unknown) => {
  const r = request(app)
    [method](path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const newMug = { name: "Mug", variants: [{ name: "Standard", price_minor: 80000, sku: "MUG-1" }] };
const create = async (body: unknown = newMug) =>
  productSchema.parse((await as(OWNER, "post", base, body)).body);

describe("access", () => {
  it("needs a sign-in; catalog.read to read, catalog.write to change; a stranger gets 404", async () => {
    expect((await request(app).get(base)).status).toBe(401);
    expect((await as(STAFF, "get", base)).status).toBe(403);
    expect((await as(READER, "get", base)).status).toBe(200);
    expect((await as(READER, "post", base, newMug)).status).toBe(403);
    expect((await as(STRANGER, "get", base)).status).toBe(404);
    expect((await as(STRANGER, "post", base, newMug)).status).toBe(404);
    expect(env.audits).toHaveLength(0);
  });
});

describe("products", () => {
  it("creates (201), reads, lists with the shop currency, and audits", async () => {
    const res = await as(OWNER, "post", base, newMug);
    expect(res.status).toBe(201);
    const p = productSchema.parse(res.body);
    expect(p.variants[0]?.currency).toBe("PKR");
    expect(productSchema.parse((await as(READER, "get", `${base}/${p.id}`)).body).name).toBe("Mug");
    const page = productPageSchema.parse((await as(READER, "get", base)).body);
    expect(page.total).toBe(1);
    expect(page.products[0]?.price_min_minor).toBe(80000);
    expect(env.audits.map((a) => a.action)).toEqual(["product.create"]);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("refuses unknown fields, a shop id, a currency, a client side status of a variant and bad query values (422)", async () => {
    const bad = [
      { ...newMug, shop_id: SHOP },
      { ...newMug, currency: "USD" },
      { name: "x", variants: [] },
      { name: "x", variants: [{ name: "v", price_minor: 0 }] },
      { name: "x", variants: [{ name: "v", price_minor: 100, status: "archived" }] },
      { name: "x", variants: [{ name: "v", price_minor: 1.5 }] },
    ];
    for (const body of bad) {
      const res = await as(OWNER, "post", base, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(problemSchema.parse(res.body).code).toBe("validation_error");
    }
    expect((await as(OWNER, "get", `${base}?limit=1000`)).status).toBe(422);
    expect((await as(OWNER, "get", `${base}?status=deleted`)).status).toBe(422);
    expect(env.audits).toHaveLength(0);
  });

  it("answers 404 for an id that is not a uuid and for a product that does not exist", async () => {
    expect((await as(OWNER, "get", `${base}/not-a-uuid`)).status).toBe(404);
    expect((await as(OWNER, "get", `${base}/00000000-0000-4000-8000-0000000000ff`)).status).toBe(
      404,
    );
    expect((await as(OWNER, "patch", `${base}/not-a-uuid`, { name: "x" })).status).toBe(404);
  });

  it("changes a product, adds and changes variants, and reports business conflicts with stable codes", async () => {
    const p = await create();
    const renamed = await as(OWNER, "patch", `${base}/${p.id}`, { name: "Big mug" });
    expect(productSchema.parse(renamed.body).name).toBe("Big mug");
    expect((await as(OWNER, "patch", `${base}/${p.id}`, {})).status).toBe(422);

    const added = await as(OWNER, "post", `${base}/${p.id}/variants`, {
      name: "Large",
      price_minor: 120000,
      sku: "MUG-2",
    });
    expect(added.status).toBe(201);
    expect(productSchema.parse(added.body).variants).toHaveLength(2);
    const dup = await as(OWNER, "post", `${base}/${p.id}/variants`, {
      name: "Dup",
      price_minor: 1,
      sku: "mug-2",
    });
    expect(dup.status).toBe(409);
    expect(problemSchema.parse(dup.body).code).toBe("sku_taken");

    const v = p.variants[0]!;
    const priced = await as(OWNER, "patch", `${base}/${p.id}/variants/${v.id}`, {
      price_minor: 90000,
    });
    expect(productSchema.parse(priced.body).variants[0]?.price_minor).toBe(90000);
    expect(
      (await as(OWNER, "patch", `${base}/${p.id}/variants/not-a-uuid`, { price_minor: 5 })).status,
    ).toBe(404);
    expect(
      problemSchema.parse(
        (
          await as(
            OWNER,
            "patch",
            `${base}/${p.id}/variants/00000000-0000-4000-8000-0000000000ff`,
            { price_minor: 5 },
          )
        ).body,
      ).code,
    ).toBe("variant_not_found");
  });

  it("category attributes are checked at runtime (clothing needs a size and a colour)", async () => {
    const bad = await as(OWNER, "post", base, {
      name: "Shirt",
      category_key: "clothing",
      variants: [{ name: "x", price_minor: 1000 }],
    });
    expect(bad.status).toBe(422);
    expect((bad.body as { errors: { path: string }[] }).errors.map((e) => e.path).sort()).toEqual([
      "variants.0.attributes.color",
      "variants.0.attributes.size",
    ]);
    const ok = await as(OWNER, "post", base, {
      name: "Shirt",
      category_key: "clothing",
      variants: [{ name: "M", price_minor: 1000, attributes: { size: "M", color: "Blue" } }],
    });
    expect(ok.status).toBe(201);
  });
});

describe("catalog reference data", () => {
  it("needs a sign-in, no shop; lists units, categories and one category with its attributes", async () => {
    expect((await request(app).get("/v1/catalog/units")).status).toBe(401);
    expect(
      unitListSchema.parse((await as(STRANGER, "get", "/v1/catalog/units")).body).units.length,
    ).toBeGreaterThan(5);
    const list = categoryListSchema.parse(
      (await as(STRANGER, "get", "/v1/catalog/categories?limit=2")).body,
    );
    expect(list.categories).toHaveLength(2);
    expect(list.total).toBe(4);
    const c = categoryDetailSchema.parse(
      (await as(STRANGER, "get", "/v1/catalog/categories/mobile_phones")).body,
    );
    expect(c.default_tracking).toBe("serial");
    expect(c.attributes.some((a) => a.key === "storage_gb" && a.level === "variant")).toBe(true);
    expect((await as(STRANGER, "get", "/v1/catalog/categories/nope")).status).toBe(404);
    expect((await as(STRANGER, "get", "/v1/catalog/categories/Bad Key")).status).toBe(404);
    expect((await as(STRANGER, "get", "/v1/catalog/categories?limit=0")).status).toBe(422);
  });
});

describe("bulk import (phase 14, written, not run)", () => {
  const url = `${base}/import`;
  const IMPORT_ID = "11111111-1111-4111-8111-111111111111";
  const body = (over: Record<string, unknown> = {}) => ({
    import_id: IMPORT_ID,
    batch_no: 1,
    dry_run: false,
    source: "csv",
    rows: [
      { row: 2, cells: { product_name: "Mug", price: "800" } },
      { row: 3, cells: { product_name: "Plate", price: "500" } },
    ],
    ...over,
  });

  it("needs a sign-in and catalog.write; a stranger gets 404", async () => {
    expect((await request(app).post(url).send(body())).status).toBe(401);
    expect((await as(READER, "post", url, body())).status).toBe(403);
    expect((await as(STAFF, "post", url, body())).status).toBe(403);
    expect((await as(STRANGER, "post", url, body())).status).toBe(404);
    expect(env.audits).toHaveLength(0);
  });

  it("checks without writing (dry run), then imports, then answers a repeated batch from its record", async () => {
    const dry = importResultSchema.parse(
      (await as(OWNER, "post", url, body({ dry_run: true }))).body,
    );
    expect(dry.totals.products_accepted).toBe(2);
    expect(productPageSchema.parse((await as(OWNER, "get", base)).body).total).toBe(0);

    const done = await as(OWNER, "post", url, body());
    expect(done.status).toBe(200);
    expect(importResultSchema.parse(done.body)).toMatchObject({
      replayed: false,
      totals: { products_accepted: 2, variants_accepted: 2 },
    });
    expect(productPageSchema.parse((await as(OWNER, "get", base)).body).total).toBe(2);

    const again = importResultSchema.parse((await as(OWNER, "post", url, body())).body);
    expect(again.replayed).toBe(true);
    expect(productPageSchema.parse((await as(OWNER, "get", base)).body).total).toBe(2);
    expect(env.audits.map((a) => a.action)).toEqual(["product.import"]);
  });

  it("refuses bad bodies (422): unknown field, no rows, too many rows, bad batch number, bad id, missing dry_run, bad column key", async () => {
    const cases = [
      body({ shop_id: SHOP }),
      body({ rows: [] }),
      body({
        rows: Array.from({ length: 501 }, (_, i) => ({
          row: i + 2,
          cells: { product_name: "x", price: "1" },
        })),
      }),
      body({ batch_no: 0 }),
      body({ import_id: "not-a-uuid" }),
      body({ dry_run: undefined }),
      body({ rows: [{ row: 2, cells: { "Product Name": "x" } }] }),
      body({ rows: [{ row: 1, cells: { product_name: "x" } }] }),
      body({ source: "pdf" }),
    ];
    for (const c of cases) {
      const res = await as(OWNER, "post", url, c);
      expect(res.status, JSON.stringify(c).slice(0, 80)).toBe(422);
    }
    expect(env.audits).toHaveLength(0);
  });

  it("accepts a body larger than the normal 100 KB limit on this route", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({
      row: i + 2,
      cells: { product_name: "x".repeat(400), price: "1", sku: `S${i}` },
    }));
    const res = await as(OWNER, "post", url, body({ rows, dry_run: true }));
    expect(res.status).toBe(200);
    expect(importResultSchema.parse(res.body).totals.rows_received).toBe(300);
  });

  it("reports the problems of a row with its file row number and no cell value", async () => {
    const res = await as(
      OWNER,
      "post",
      url,
      body({
        dry_run: true,
        rows: [{ row: 7, cells: { product_name: "Mug", price: "SECRET-PRICE" } }],
      }),
    );
    const r = importResultSchema.parse(res.body);
    expect(r.errors).toEqual([
      { row: 7, column: "price", code: "invalid_price", message: expect.any(String) },
    ]);
    expect(JSON.stringify(res.body)).not.toContain("SECRET-PRICE");
  });
});
