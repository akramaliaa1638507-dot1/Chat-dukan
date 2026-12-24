import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, onboardingStateSchema, problemSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createOnboardingService } from "../modules/onboarding/service.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakeOnboardingRepo } from "../test-support/fake-onboarding.js";
import { FakeSettingsRepo } from "../test-support/fake-settings.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KEY = "0b8f7a3e-5c1d-4e2a-9f10-6a7b8c9d0e1f";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let ids: FakeIdentityStore;
let env: FakePrivacyEnv;
let repo: FakeOnboardingRepo;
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
  ids.addMembership(OWNER, ids.makeShop(SHOP, "Alpha"), "owner", PERMISSIONS);
  ids.addMembership(STAFF, ids.makeShop(SHOP, "Alpha"), "staff", ["shop.read"]);
  env = new FakePrivacyEnv();
  repo = new FakeOnboardingRepo(env);
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    onboardingService: createOnboardingService({
      tx: env.tx,
      repo,
      privacyRepo: env.repo,
      settingsRepo: new FakeSettingsRepo(env),
    }),
  });
});

const base = `/v1/shops/${SHOP}/onboarding`;
const as = async (user: string, method: "get" | "put" | "post", path: string, body?: unknown) => {
  const r = request(app)
    [method](`${base}${path}`)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const EXPLICIT: [string, unknown][] = [
  ["channels", { channels: ["website_chat"] }],
  ["payments", { methods: ["cash_on_delivery"] }],
  ["terms", { terms: true, privacy: true }],
];

describe("access", () => {
  it("needs a sign-in and settings.write: staff gets 403, a stranger 404", async () => {
    for (const [m, p, b] of [
      ["get", ""],
      ["put", "/steps/ai", { provider: "openai" }],
      ["post", "/complete", {}],
    ] as ["get" | "put" | "post", string, unknown?][]) {
      expect((await request(app)[m](`${base}${p}`)).status, `${m} ${p}`).toBe(401);
      expect((await as(STAFF, m, p, b)).status, `${m} ${p} staff`).toBe(403);
      expect((await as(STRANGER, m, p, b)).status, `${m} ${p} stranger`).toBe(404);
    }
    expect(Object.keys(repo.shops)).toHaveLength(0);
  });
});

describe("the wizard", () => {
  it("starts with defaults for the shop's own country", async () => {
    const res = await as(OWNER, "get", "");
    expect(res.status).toBe(200);
    const s = onboardingStateSchema.parse(res.body);
    expect(s.status).toBe("in_progress");
    expect(s.defaults["currency"]).toEqual({ currency: "PKR" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("saves a step, refuses a wrong one (422), and knows only the real step names (404)", async () => {
    expect((await as(OWNER, "put", "/steps/ai", { provider: "google" })).status).toBe(200);
    const bad = await as(OWNER, "put", "/steps/languages", {
      dashboard_language: "en",
      customer_languages: ["fr"],
    });
    expect(bad.status).toBe(422);
    expect(problemSchema.parse(bad.body).code).toBe("validation_error");
    expect((await as(OWNER, "put", "/steps/nonsense", {})).status).toBe(404);
    expect(
      (await as(OWNER, "put", "/steps/ai", { provider: "openai", shop_id: SHOP })).status,
    ).toBe(422);
    expect((await as(OWNER, "get", "")).body.answers).toEqual({ ai: { provider: "google" } });
  });

  it("will not finish until connecting accounts, payments and terms were answered by the merchant", async () => {
    const res = await as(OWNER, "post", "/complete", {});
    expect(res.status).toBe(422);
    expect(problemSchema.parse(res.body).code).toBe("onboarding_incomplete");
    expect(res.body.errors.map((e: { path: string }) => e.path)).toEqual([
      "channels",
      "payments",
      "terms",
    ]);
  });

  it("finishes with defaults for the rest, activates the shop, and cannot be repeated", async () => {
    for (const [step, answer] of EXPLICIT)
      expect((await as(OWNER, "put", `/steps/${step}`, answer)).status).toBe(200);
    const done = await as(OWNER, "post", "/complete", {});
    expect(done.status).toBe(200);
    expect(onboardingStateSchema.parse(done.body).status).toBe("completed");
    expect(repo.shops[SHOP]?.status).toBe("active");
    expect(env.consents.map((c) => c.purpose)).toEqual(["terms", "privacy_notice"]);
    expect((await as(OWNER, "post", "/complete", {})).status).toBe(409);
    expect((await as(OWNER, "put", "/steps/ai", { provider: "google" })).status).toBe(409);
  });
});

describe("creating a shop twice with the same key (brief item 23)", () => {
  const body = { name: "Ali Store", business_country: "PK" };
  const post = async (key?: string) => {
    const r = request(app)
      .post("/v1/shops")
      .set("Authorization", `Bearer ${await sign(STRANGER)}`);
    return (key ? r.set("Idempotency-Key", key) : r).send(body);
  };
  it("returns the same shop for the same key, a new one without a key or with another key", async () => {
    const a = await post(KEY);
    const b = await post(KEY);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    const c = await post("1c9f7a3e-5c1d-4e2a-9f10-6a7b8c9d0e1f");
    const d = await post();
    expect(c.body.id).not.toBe(a.body.id);
    expect(d.body.id).not.toBe(a.body.id);
  });
  it("refuses a key that is not a UUID (422)", async () => {
    expect((await post("not-a-uuid")).status).toBe(422);
  });
});
