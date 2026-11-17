import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, problemSchema, settingsResponseSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createSettingsService } from "../modules/settings/service.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import { FakeSettingsRepo } from "../test-support/fake-settings.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let ids: FakeIdentityStore;
let env: FakePrivacyEnv;
let repo: FakeSettingsRepo;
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
  ids = new FakeIdentityStore();
  // makeShop starts a shop in onboarding; settings tests need an active one
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(STAFF, shop, "staff", ["shop.read"]);
  env = new FakePrivacyEnv();
  repo = new FakeSettingsRepo(env);
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    settingsService: createSettingsService({ tx: env.tx, repo }),
  });
});

const url = `/v1/shops/${SHOP}/settings`;
const as = async (user: string, method: "get" | "patch", body?: unknown) => {
  const r = request(app)
    [method](url)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("access", () => {
  it("needs a sign-in; any member reads (shop.read); only settings.write changes; a stranger gets 404", async () => {
    expect((await request(app).get(url)).status).toBe(401);
    expect((await as(STAFF, "get")).status).toBe(200);
    expect((await as(STAFF, "patch", { ai: { provider: "google" } })).status).toBe(403);
    expect((await as(STRANGER, "get")).status).toBe(404);
    expect((await as(STRANGER, "patch", { ai: { provider: "google" } })).status).toBe(404);
    expect(env.audits).toHaveLength(0);
  });
});

describe("reading", () => {
  it("answers defaults with the reserved assistant slot, and never accepts the country", async () => {
    const res = await as(OWNER, "get");
    const s = settingsResponseSchema.parse(res.body);
    expect(s.customized).toBe(false);
    expect(s.assistant).toEqual({ available: false, autonomy_level: null });
    expect(s.business.business_country).toBe("PK");
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});

describe("changing", () => {
  it("saves a section and answers the whole new settings; the audit row names only what changed", async () => {
    const res = await as(OWNER, "patch", { ai: { provider: "google" } });
    expect(res.status).toBe(200);
    expect(settingsResponseSchema.parse(res.body).ai.provider).toBe("google");
    expect(settingsResponseSchema.parse((await as(OWNER, "get")).body).customized).toBe(true);
    expect(Object.keys(env.audits[0]!.after as object)).toEqual(["ai"]);
  });

  it("refuses an empty body, unknown fields, the business country and a shop id (422)", async () => {
    for (const body of [
      {},
      { business: {} },
      { business: { business_country: "FR" } },
      { shop_id: SHOP },
      { ordering: { mode: "automatic", auto_limit_minor: null } },
    ]) {
      const res = await as(OWNER, "patch", body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(problemSchema.parse(res.body).code).toBe("validation_error");
    }
    expect(env.audits).toHaveLength(0);
  });

  it("checks against the shop's own country (languages, time zone)", async () => {
    expect(
      (
        await as(OWNER, "patch", {
          languages: { dashboard_language: "en", customer_languages: ["fr"] },
        })
      ).status,
    ).toBe(422);
    expect((await as(OWNER, "patch", { business: { timezone: "Europe/Paris" } })).status).toBe(422);
    expect(
      (
        await as(OWNER, "patch", {
          business: { timezone: "Asia/Karachi", name: "Ali General Store" },
        })
      ).status,
    ).toBe(200);
  });

  it("the currency is locked once the shop is active (409)", async () => {
    const res = await as(OWNER, "patch", { business: { currency: "USD" } });
    expect(res.status).toBe(409);
    expect(problemSchema.parse(res.body).code).toBe("currency_locked");
  });

  it("only changes the shop of the verified membership", async () => {
    await as(OWNER, "patch", { ai: { provider: "anthropic" } });
    expect([...env.contexts.map((c) => c.shopId)].every((s) => s === SHOP)).toBe(true);
  });
});
