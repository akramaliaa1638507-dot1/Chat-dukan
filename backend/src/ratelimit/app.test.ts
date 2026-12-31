import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS, problemSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { DEFAULT_POLICIES } from "./policy.js";
import type { Policies } from "./policy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const MFA_USER = "44444444-4444-4444-8444-444444444444";
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let verifier: ReturnType<typeof createJwksVerifier>;
let ids: FakeIdentityStore;
let sign: (sub: string, claims?: Record<string, unknown>) => Promise<string>;

const policies = (over: Partial<Policies>): Policies => ({ ...DEFAULT_POLICIES, ...over });
const WIDE = { limit: 1000, windowMs: 60_000 };

function makeApp(over: Partial<Policies>, env: Record<string, string> = {}) {
  return createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", ...env }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    rateLimitPolicies: policies(over),
  });
}

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  verifier = createJwksVerifier({ getKey: createLocalJWKSet({ keys: [jwk] }), issuer: ISSUER });
  ids = new FakeIdentityStore();
  ids.addMembership(OWNER, ids.makeShop(SHOP_A, "Alpha"), "owner", PERMISSIONS);
  ids.addMembership(STAFF, ids.makeShop(SHOP_A, "Alpha"), "staff", ["shop.read"]);
  ids.mfaUsers.add(MFA_USER);
  sign = (sub, claims = {}) =>
    new SignJWT({ role: "authenticated", email: "a@example.com", ...claims })
      .setProtectedHeader({ alg: "ES256", kid: "k1" })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience("authenticated")
      .setExpirationTime("5m")
      .setSubject(sub)
      .sign(privateKey);
});

const as = async (app: ReturnType<typeof makeApp>, user: string, path: string, claims?: Record<string, unknown>) =>
  request(app).get(path).set("Authorization", `Bearer ${await sign(user, claims)}`);

describe("per user", () => {
  it("answers 429 rate_limited with Retry-After after the limit, and only for that user", async () => {
    const app = makeApp({ user: { name: "user", limit: 3, windowMs: 60_000 } });
    for (let i = 0; i < 3; i += 1) {
      const ok = await as(app, OWNER, "/v1/me/shops");
      expect(ok.status).toBe(200);
      expect(ok.headers["ratelimit-limit"]).toBe("3");
      expect(ok.headers["ratelimit-remaining"]).toBe(String(2 - i));
    }
    const res = await as(app, OWNER, "/v1/me/shops");
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect(problemSchema.parse(res.body).code).toBe("rate_limited");
    expect((await as(app, STAFF, "/v1/me/shops")).status).toBe(200);
  });
});

describe("per IP", () => {
  it("limits everything except /health", async () => {
    const app = makeApp({ ip: { name: "ip", limit: 3, windowMs: 60_000 } });
    for (let i = 0; i < 3; i += 1) expect((await request(app).get("/v1/config/countries")).status).toBe(200);
    expect((await request(app).get("/v1/config/countries")).status).toBe(429);
    for (let i = 0; i < 10; i += 1) expect((await request(app).get("/health")).status).toBe(200);
  });
});

describe("per shop", () => {
  it("is shared by the members of a shop", async () => {
    const app = makeApp({ shop: { name: "shop", limit: 2, windowMs: 60_000 }, user: { name: "user", ...WIDE } });
    expect((await as(app, OWNER, `/v1/shops/${SHOP_A}`)).status).toBe(200);
    expect((await as(app, STAFF, `/v1/shops/${SHOP_A}`)).status).toBe(200);
    expect((await as(app, OWNER, `/v1/shops/${SHOP_A}`)).status).toBe(429);
  });

  it("a stranger cannot use up another shop's budget", async () => {
    const app = makeApp({ shop: { name: "shop", limit: 2, windowMs: 60_000 }, user: { name: "user", ...WIDE } });
    for (let i = 0; i < 10; i += 1) expect((await as(app, STRANGER, `/v1/shops/${SHOP_A}`)).status).toBe(404);
    const owner = await as(app, OWNER, `/v1/shops/${SHOP_A}`);
    expect(owner.status).toBe(200);
    expect(owner.headers["ratelimit-remaining"]).toBe("1");
  });
});

describe("token failures", () => {
  it("counts refused tokens, then answers 429 to bad ones while a valid token still works", async () => {
    const app = makeApp({ authFailures: { name: "authfail", limit: 3, windowMs: 60_000 } });
    for (let i = 0; i < 4; i += 1) expect((await request(app).get("/v1/me/shops").set("Authorization", "Bearer garbage.token.value")).status).toBe(401);
    expect((await request(app).get("/v1/me/shops").set("Authorization", "Bearer garbage.token.value")).status).toBe(429);
    expect((await request(app).get("/v1/me/shops")).status).toBe(429);
    expect((await as(app, OWNER, "/v1/me/shops")).status).toBe(200);
  });

  it("does not count second-factor refusals (a person signing in cannot lock themselves out)", async () => {
    const app = makeApp({ authFailures: { name: "authfail", limit: 3, windowMs: 60_000 } });
    for (let i = 0; i < 8; i += 1) {
      const res = await as(app, MFA_USER, "/v1/me/shops", { aal: "aal1" });
      expect(res.status).toBe(401);
      expect(problemSchema.parse(res.body).code).toBe("mfa_required");
    }
  });
});

describe("creating shops", () => {
  it("is limited per user", async () => {
    const app = makeApp({ createShop: { name: "create_shop", limit: 2, windowMs: 60_000 } });
    const post = async () =>
      request(app)
        .post("/v1/shops")
        .set("Authorization", `Bearer ${await sign(STRANGER)}`)
        .send({ name: "My shop", business_country: "PK", timezone: "Asia/Karachi" });
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(429);
  });
});

describe("hardening", () => {
  const app = makeApp({});

  it("refuses a body that is not JSON (415)", async () => {
    const res = await request(app)
      .post("/v1/shops")
      .set("Authorization", `Bearer ${await sign(OWNER)}`)
      .set("Content-Type", "text/plain")
      .send("name=x");
    expect(res.status).toBe(415);
    expect(problemSchema.parse(res.body).code).toBe("unsupported_media_type");
  });

  it("sends a closed policy and no-store on API answers", async () => {
    const res = await as(app, OWNER, "/v1/me/shops");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("turns the limits off only when told to (never in production)", async () => {
    const off = makeApp({ ip: { name: "ip", limit: 1, windowMs: 60_000 } }, { RATE_LIMIT_ENABLED: "false" });
    for (let i = 0; i < 5; i += 1) expect((await request(off).get("/v1/config/countries")).status).toBe(200);
    expect(() => loadConfig({ NODE_ENV: "production", RATE_LIMIT_ENABLED: "false", SUPABASE_URL: "https://x.supabase.co", DATABASE_URL: "postgres://u:p@h/db", SECRETS_KEYS: "main:1:" + Buffer.alloc(32, 1).toString("base64"), SECRETS_ACTIVE_KEY: "main:1" })).toThrow();
  });
});
