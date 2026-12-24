import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { KeyLike } from "jose";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { problemSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { createJwksVerifier } from "./token-verifier.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

let app: ReturnType<typeof createApp>;
let sign: (
  claims?: Record<string, unknown>,
  opts?: { exp?: string | number; issuer?: string; key?: KeyLike },
) => Promise<string>;
let otherKey: KeyLike;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const other = await generateKeyPair("ES256");
  otherKey = other.privateKey;
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  const verifier = createJwksVerifier({
    getKey: createLocalJWKSet({ keys: [jwk] }),
    issuer: ISSUER,
  });
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: new FakeIdentityStore(),
  });
  sign = async (claims = {}, opts = {}) => {
    const base: Record<string, unknown> = {
      role: "authenticated",
      email: "a@example.com",
      ...claims,
    };
    const jwt = new SignJWT(base)
      .setProtectedHeader({ alg: "ES256", kid: "k1" })
      .setIssuedAt()
      .setIssuer(opts.issuer ?? ISSUER)
      .setAudience("authenticated")
      .setExpirationTime(opts.exp ?? "5m");
    if (!("sub" in claims) || claims["sub"] !== null)
      jwt.setSubject(typeof claims["sub"] === "string" ? claims["sub"] : USER_A);
    return jwt.sign(opts.key ?? privateKey);
  };
});

async function expectUnauthorized(res: request.Response) {
  expect(res.status).toBe(401);
  expect(res.headers["www-authenticate"]).toBe("Bearer");
  expect(res.headers["content-type"]).toContain("application/problem+json");
  expect(problemSchema.parse(res.body).code).toBe("unauthorized");
}

describe("GET /v1/me", () => {
  it("returns the identity from a valid token", async () => {
    const res = await request(app)
      .get("/v1/me")
      .set("Authorization", `Bearer ${await sign()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      user_id: USER_A,
      email: "a@example.com",
      display_name: null,
      locale: null,
    });
  });

  it("ignores identity headers sent by the client", async () => {
    const res = await request(app)
      .get("/v1/me")
      .set("Authorization", `Bearer ${await sign()}`)
      .set("X-User-Id", USER_B);
    expect(res.body.user_id).toBe(USER_A);
  });

  it("refuses a missing or malformed Authorization header", async () => {
    await expectUnauthorized(await request(app).get("/v1/me"));
    await expectUnauthorized(await request(app).get("/v1/me").set("Authorization", "Basic abc"));
    await expectUnauthorized(await request(app).get("/v1/me").set("Authorization", "Bearer"));
  });

  it("refuses an expired token", async () => {
    const token = await sign({}, { exp: Math.floor(Date.now() / 1000) - 60 });
    await expectUnauthorized(
      await request(app).get("/v1/me").set("Authorization", `Bearer ${token}`),
    );
  });

  it("refuses a wrong issuer", async () => {
    const token = await sign({}, { issuer: "https://evil.example/auth/v1" });
    await expectUnauthorized(
      await request(app).get("/v1/me").set("Authorization", `Bearer ${token}`),
    );
  });

  it("refuses a token signed by a different key", async () => {
    const token = await sign({}, { key: otherKey });
    await expectUnauthorized(
      await request(app).get("/v1/me").set("Authorization", `Bearer ${token}`),
    );
  });

  it("refuses the anon role", async () => {
    const token = await sign({ role: "anon" });
    await expectUnauthorized(
      await request(app).get("/v1/me").set("Authorization", `Bearer ${token}`),
    );
  });

  it("refuses a token with a bad subject", async () => {
    const token = await sign({ sub: "not-a-uuid" });
    await expectUnauthorized(
      await request(app).get("/v1/me").set("Authorization", `Bearer ${token}`),
    );
  });

  it("refuses a token made with a shared secret (HS256)", async () => {
    const token = await new SignJWT({ role: "authenticated" })
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .setIssuer(ISSUER)
      .setAudience("authenticated")
      .setSubject(USER_A)
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode("a-shared-secret-of-sufficient-length-0123456789"));
    await expectUnauthorized(
      await request(app).get("/v1/me").set("Authorization", `Bearer ${token}`),
    );
  });

  it("refuses everyone when Supabase is not configured", async () => {
    const closed = createApp(
      loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }),
      createLogger("silent"),
    );
    await expectUnauthorized(
      await request(closed)
        .get("/v1/me")
        .set("Authorization", `Bearer ${await sign()}`),
    );
  });
});

describe("config", () => {
  it("requires SUPABASE_URL and DATABASE_URL in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow();
    expect(() =>
      loadConfig({ NODE_ENV: "production", SUPABASE_URL: "https://x.supabase.co" }),
    ).toThrow();
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        SUPABASE_URL: "https://x.supabase.co",
        DATABASE_URL: "postgresql://app_api:pw@db.example.com:6543/postgres",
        SECRETS_KEYS: "main:1:" + Buffer.alloc(32, 1).toString("base64"),
        SECRETS_ACTIVE_KEY: "main:1",
      }),
    ).not.toThrow();
  });
});
