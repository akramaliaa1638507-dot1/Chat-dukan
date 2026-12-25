import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { LogisticsAdviceService } from "../modules/ai/runtime/logistics-api.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 180d: the logistics routes with a fake service. NOT run.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // all permissions
const STAFF = "22222222-2222-4222-8222-222222222222"; // delivery.assign only
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let app: ReturnType<typeof createApp>;
let calls: string[];

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  verifier = createJwksVerifier({ getKey: createLocalJWKSet({ keys: [jwk] }), issuer: ISSUER });
  sign = (sub) => new SignJWT({ role: "authenticated", email: "a@example.com" }).setProtectedHeader({ alg: "ES256", kid: "k1" }).setIssuedAt().setIssuer(ISSUER).setAudience("authenticated").setExpirationTime("5m").setSubject(sub).sign(privateKey);
});

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(STAFF, shop, "staff", ["shop.read", "delivery.assign"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const service: LogisticsAdviceService = {
    enabled: async (u, s) => { calls.push(`enabled ${u} ${s}`); return false; },
    setEnabled: async (u, s, e) => { calls.push(`set ${u} ${s} ${e}`); },
    ask: async (u, s, x, k) => { calls.push(`ask ${u} ${s} ${x} ${k}`); return "asked"; },
    advice: async () => null,
    runEnded: async (u, s, k) => { calls.push(`ended ${u} ${s} ${k}`); return true; },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), { tokenVerifier: verifier, identityStore: ids, logisticsAdviceService: service });
});

const ID = "55555555-5555-4555-8555-555555555555";
const base = `/v1/shops/${SHOP}/ai/logistics`;
const advice = `/exceptions/${ID}/advice`;
const as = async (user: string, method: "get" | "put" | "post", path: string, body?: unknown) => {
  const r = request(app)[method](base + path).set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("logistics routes", () => {
  it("needs a sign-in, and a stranger reaches nothing", async () => {
    expect((await request(app).get(base + advice)).status).toBe(401);
    expect([403, 404]).toContain((await as(OUTSIDER, "post", advice, { request_key: ID })).status);
    expect(calls).toEqual([]);
  });
  it("switching the agent needs ai.manage", async () => {
    expect((await as(STAFF, "put", "/agent", { enabled: true })).status).toBe(403);
    expect((await as(STAFF, "get", "/agent")).status).toBe(403);
    expect((await as(OWNER, "put", "/agent", { enabled: true })).status).toBe(200);
    expect(calls).toEqual([`set ${OWNER} ${SHOP} true`]);
  });
  it("asks as the signed-in person and refuses a person named in the body", async () => {
    expect((await as(STAFF, "post", advice, { request_key: ID, userId: OWNER })).status).toBe(422);
    expect((await as(STAFF, "post", advice, { request_key: ID })).status).toBe(202);
    expect(calls).toEqual([`ask ${STAFF} ${SHOP} ${ID} ${ID}`]);
  });
  it("looks at the run only when a request key is given", async () => {
    expect((await as(STAFF, "get", advice)).body).toEqual({ advice: null, run_ended: false });
    expect((await as(STAFF, "get", `${advice}?request_key=${ID}`)).body).toEqual({ advice: null, run_ended: true });
    expect((await as(STAFF, "get", `${advice}?request_key=x`)).status).toBe(422);
  });
});
