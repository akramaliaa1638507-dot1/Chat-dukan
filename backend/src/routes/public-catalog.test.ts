import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_POLICIES } from "../ratelimit/policy.js";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createPublicCatalogService } from "../modules/public-catalog/service.js";
import { FakeCatalogPublishing } from "../test-support/fake-public-catalog.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SHOP_OFF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let env: FakePrivacyEnv;
let fake: FakeCatalogPublishing;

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

function makeApp(over: { publicLimit?: number } = {}) {
  return createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    publicCatalogService: createPublicCatalogService({ tx: env.tx, repo: fake }),
    ...(over.publicLimit
      ? {
          rateLimitPolicies: {
            ...DEFAULT_POLICIES,
            publicCatalog: { name: "public_catalog", limit: over.publicLimit, windowMs: 60_000 },
          },
        }
      : {}),
  });
}

let app: ReturnType<typeof createApp>;
beforeEach(() => {
  env = new FakePrivacyEnv();
  fake = new FakeCatalogPublishing(env);
  fake.seedShop(SHOP_A, "alpha-shop", { name: "Alpha", enabled: true });
  fake.seedShop(SHOP_B, "bravo-shop", { name: "Bravo", enabled: true });
  fake.seedShop(SHOP_OFF, "charlie-off", { name: "Charlie", enabled: false });
  fake.seedProduct(SHOP_A, "10000000-0000-4000-8000-000000000001", {
    name: "Alpha shirt",
    variants: [{ name: "M", on_hand: 4 }],
  });
  fake.seedProduct(SHOP_B, "10000000-0000-4000-8000-000000000002", { name: "Bravo hat" });
  fake.seedProduct(SHOP_OFF, "10000000-0000-4000-8000-000000000003", { name: "Charlie secret" });
  app = makeApp();
});

const get = (path: string) => request(app).get(path);
const stripId = (b: Record<string, unknown>) => ({ ...b, request_id: "" });

describe("GET /v1/public/catalog/:slug", () => {
  it("answers without any sign-in, with the shop's own products, and is never cached by the API", async () => {
    const res = await get("/v1/public/catalog/alpha-shop");
    expect(res.status).toBe(200);
    expect(res.body.shop).toEqual({
      name: "Alpha",
      slug: "alpha-shop",
      currency: "PKR",
      language: "ur",
    });
    expect(res.body.products.map((p: { name: string }) => p.name)).toEqual(["Alpha shirt"]);
    expect(res.body.products[0].variants[0]).toMatchObject({ name: "M", in_stock: true });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("ignores a token, a wrong token and any shop id in a header, a query or a path-like value", async () => {
    const good = await get("/v1/public/catalog/alpha-shop").set(
      "Authorization",
      `Bearer ${await sign("11111111-1111-4111-8111-111111111111")}`,
    );
    const bad = await get("/v1/public/catalog/alpha-shop").set(
      "Authorization",
      "Bearer not-a-token",
    );
    const forged = await get("/v1/public/catalog/alpha-shop")
      .set("X-Shop-Id", SHOP_B)
      .set("X-Tenant-Id", SHOP_B);
    for (const res of [good, bad, forged]) {
      expect(res.status).toBe(200);
      expect(res.body.products.map((p: { name: string }) => p.name)).toEqual(["Alpha shirt"]);
    }
    // a shop id in the query is not a known parameter: refused, never obeyed
    const viaQuery = await get(`/v1/public/catalog/alpha-shop?shop_id=${SHOP_B}`);
    expect(viaQuery.status).toBe(422);
    // a shop id used as the "slug" finds nothing
    expect((await get(`/v1/public/catalog/${SHOP_A}`)).status).toBe(404);
  });

  it("answers the same 404 for an unknown slug, a page that is off and a malformed slug, without naming the shop", async () => {
    const unknown = await get("/v1/public/catalog/no-such-shop");
    const off = await get("/v1/public/catalog/charlie-off");
    const malformed = await get("/v1/public/catalog/Not%20A%20Slug");
    const upper = await get("/v1/public/catalog/ALPHA-SHOP");
    for (const res of [unknown, off, malformed, upper]) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("not_found");
      expect(JSON.stringify(res.body)).not.toMatch(/Charlie|charlie|secret/);
    }
    expect(stripId(off.body)).toEqual(stripId(unknown.body));
    expect(stripId(malformed.body)).toEqual(stripId(unknown.body));
  });

  it("never leaks the private fields of a shop that has the page off", async () => {
    const res = await get("/v1/public/catalog/charlie-off");
    expect(JSON.stringify(res.body)).not.toContain("Charlie");
  });

  it("refuses a bad query with 422 for every slug alike (the check does not depend on the shop existing)", async () => {
    for (const q of [
      "limit=0",
      "limit=1000",
      "limit=abc",
      "offset=-1",
      "offset=100000",
      "category=A%20B",
      "category=%27%3B--",
      "unknown=1",
    ]) {
      const known = await get(`/v1/public/catalog/alpha-shop?${q}`);
      const unknown = await get(`/v1/public/catalog/no-such-shop?${q}`);
      expect(known.status, q).toBe(422);
      expect(unknown.status, q).toBe(422);
      expect(stripId(known.body), q).toEqual(stripId(unknown.body));
    }
  });

  it("accepts a page size and a category", async () => {
    expect(
      (await get("/v1/public/catalog/alpha-shop?limit=48&offset=0&category=general")).status,
    ).toBe(200);
    expect((await get("/v1/public/catalog/alpha-shop?category=general")).body.total).toBe(1);
    expect((await get("/v1/public/catalog/alpha-shop?category=grocery")).body.total).toBe(0);
  });

  it("only offers GET", async () => {
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await request(app)[method]("/v1/public/catalog/alpha-shop").send({});
      expect([401, 404, 405, 415], method).toContain(res.status); // other methods fall through to the signed-in router (401)
      expect(res.status, method).not.toBe(200);
    }
  });

  it("is limited per client network, with Retry-After, and the refusal shows no shop data", async () => {
    app = makeApp({ publicLimit: 3 });
    for (let i = 0; i < 3; i += 1)
      expect((await get("/v1/public/catalog/alpha-shop")).status).toBe(200);
    const res = await get("/v1/public/catalog/alpha-shop");
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("rate_limited");
    expect(res.headers["retry-after"]).toBeDefined();
    expect(JSON.stringify(res.body)).not.toContain("Alpha");
    // the limit is per network, not per shop: another slug from the same client is limited too
    expect((await get("/v1/public/catalog/bravo-shop")).status).toBe(429);
  });

  it("the signed-in routes still need a sign-in (the public mount did not open them)", async () => {
    expect((await get("/v1/me")).status).toBe(401);
    expect((await get(`/v1/shops/${SHOP_A}`)).status).toBe(401);
    expect((await get(`/v1/shops/${SHOP_A}/products`)).status).toBe(401);
    expect((await get(`/v1/shops/${SHOP_A}/catalog-page`)).status).toBe(401);
    // there is no list of shops: a path without a slug falls through to the signed-in router and is refused there
    expect((await get("/v1/public/catalog")).status).toBe(401);
    expect((await get("/v1/public")).status).toBe(401);
  });
});
