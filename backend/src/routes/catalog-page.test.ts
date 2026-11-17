import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, catalogPageStateSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createCatalogPageService } from "../modules/public-catalog/service.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakeCatalogPublishing } from "../test-support/fake-public-catalog.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222"; // shop.read only
const READER = "44444444-4444-4444-8444-444444444444"; // catalog.read only
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SETUP_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let env: FakePrivacyEnv;
let fake: FakeCatalogPublishing;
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
  const setup = ids.makeShop(SETUP_SHOP, "Bravo");
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(OWNER, setup, "owner", PERMISSIONS);
  ids.addMembership(STAFF, shop, "staff", ["shop.read"]);
  ids.addMembership(READER, shop, "staff", ["shop.read", "catalog.read"]);
  env = new FakePrivacyEnv();
  fake = new FakeCatalogPublishing(env);
  fake.seedShop(SHOP, shop.slug, { name: "Alpha", enabled: false });
  fake.seedShop(SETUP_SHOP, setup.slug, { name: "Bravo", status: "onboarding", enabled: false });
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    catalogPageService: createCatalogPageService({ tx: env.tx, repo: fake }),
  });
});

const base = (shop = SHOP) => `/v1/shops/${shop}/catalog-page`;
const as = async (user: string, method: "get" | "put", path: string, body?: unknown) => {
  const r = request(app)
    [method](path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("access", () => {
  it("needs a sign-in; catalog.read to read, catalog.write to change; a stranger gets 404", async () => {
    expect((await request(app).get(base())).status).toBe(401);
    expect((await request(app).put(base()).send({ enabled: true })).status).toBe(401);
    expect((await as(STAFF, "get", base())).status).toBe(403);
    expect((await as(READER, "get", base())).status).toBe(200);
    expect((await as(READER, "put", base(), { enabled: true })).status).toBe(403);
    expect((await as(STRANGER, "get", base())).status).toBe(404);
    expect((await as(STRANGER, "put", base(), { enabled: true })).status).toBe(404);
    expect(fake.shop(SHOP).enabled).toBe(false);
    expect(env.audits).toHaveLength(0);
  });
});

describe("the switch", () => {
  it("starts off, turns on, turns off, is audited, and is never cached", async () => {
    const first = await as(OWNER, "get", base());
    expect(catalogPageStateSchema.parse(first.body)).toMatchObject({
      enabled: false,
      can_enable: true,
    });
    const on = await as(OWNER, "put", base(), { enabled: true });
    expect(on.status).toBe(200);
    expect(catalogPageStateSchema.parse(on.body).enabled).toBe(true);
    expect(on.headers["cache-control"]).toBe("no-store");
    expect(fake.shop(SHOP).enabled).toBe(true);
    await as(OWNER, "put", base(), { enabled: false });
    expect(fake.shop(SHOP).enabled).toBe(false);
    expect(env.audits.map((a) => a.action)).toEqual([
      "catalog_page.enable",
      "catalog_page.disable",
    ]);
  });

  it("the same body twice writes one audit entry", async () => {
    await as(OWNER, "put", base(), { enabled: true });
    await as(OWNER, "put", base(), { enabled: true });
    expect(env.audits).toHaveLength(1);
  });

  it("refuses to turn on a shop that is still in setup (409), and says it cannot be turned on", async () => {
    const res = await as(OWNER, "put", base(SETUP_SHOP), { enabled: true });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("shop_not_active");
    expect(
      catalogPageStateSchema.parse((await as(OWNER, "get", base(SETUP_SHOP))).body).can_enable,
    ).toBe(false);
    expect(fake.shop(SETUP_SHOP).enabled).toBe(false);
  });

  it("refuses a body with a shop id, extra fields, or a value that is not a boolean (422)", async () => {
    for (const body of [
      { enabled: true, shop_id: SETUP_SHOP },
      { enabled: "yes" },
      { enabled: 1 },
      {},
      { published: true },
    ]) {
      const res = await as(OWNER, "put", base(), body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
    expect(fake.shop(SHOP).enabled).toBe(false);
    expect(fake.shop(SETUP_SHOP).enabled).toBe(false);
  });

  it("a shop id in the URL that the person does not belong to never changes that shop", async () => {
    const res = await as(STRANGER, "put", base(SETUP_SHOP), { enabled: true });
    expect(res.status).toBe(404);
    expect(fake.shop(SETUP_SHOP).enabled).toBe(false);
  });
});
