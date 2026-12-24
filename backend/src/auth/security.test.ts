import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { KeyLike } from "jose";
import express from "express";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { problemSchema, securityResponseSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { errorHandler } from "../middleware/errors.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { requireAuth } from "./require-auth.js";
import { loadSecurity, requireAal2 } from "./security.js";
import { createJwksVerifier } from "./token-verifier.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const PLAIN = "11111111-1111-4111-8111-111111111111";
const WITH_MFA = "22222222-2222-4222-8222-222222222222";
const UNVERIFIED = "33333333-3333-4333-8333-333333333333";
const DISABLED = "44444444-4444-4444-8444-444444444444";

let store: FakeIdentityStore;
let app: ReturnType<typeof createApp>;
let appEmailOff: ReturnType<typeof createApp>;
let verifier: ReturnType<typeof createJwksVerifier>;
let sign: (sub: string, claims?: Record<string, unknown>) => Promise<string>;
let otherKey: KeyLike;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  otherKey = (await generateKeyPair("ES256")).privateKey;
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  verifier = createJwksVerifier({ getKey: createLocalJWKSet({ keys: [jwk] }), issuer: ISSUER });
  store = new FakeIdentityStore();
  store.mfaUsers.add(WITH_MFA);
  store.unverifiedEmail.add(UNVERIFIED);
  store.disabled.add(DISABLED);
  const logger = createLogger("silent");
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), logger, {
    tokenVerifier: verifier,
    identityStore: store,
  });
  appEmailOff = createApp(
    loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", REQUIRE_VERIFIED_EMAIL: "false" }),
    logger,
    {
      tokenVerifier: verifier,
      identityStore: store,
    },
  );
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

const bearer = async (sub: string, claims?: Record<string, unknown>) =>
  `Bearer ${await sign(sub, claims)}`;

describe("token level (aal)", () => {
  it("reads aal2 only when the signed claim says exactly aal2", async () => {
    expect((await verifier(await sign(PLAIN, { aal: "aal2" }))).aal).toBe("aal2");
    for (const aal of ["aal1", "AAL2", "aal3", 2, null]) {
      expect((await verifier(await sign(PLAIN, { aal }))).aal).toBe("aal1");
    }
    expect((await verifier(await sign(PLAIN))).aal).toBe("aal1");
  });

  it("a token signed with another key cannot claim aal2", async () => {
    const forged = await new SignJWT({ role: "authenticated", aal: "aal2" })
      .setProtectedHeader({ alg: "ES256", kid: "k1" })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience("authenticated")
      .setExpirationTime("5m")
      .setSubject(WITH_MFA)
      .sign(otherKey);
    const res = await request(app).get("/v1/me/shops").set("Authorization", `Bearer ${forged}`);
    expect(res.status).toBe(401);
    expect(problemSchema.parse(res.body).code).toBe("unauthorized");
  });

  it("ignores any client-sent header that claims a level", async () => {
    const res = await request(app)
      .get("/v1/me/shops")
      .set("Authorization", await bearer(WITH_MFA))
      .set("X-Aal", "aal2")
      .set("X-Auth-Aal", "aal2");
    expect(res.status).toBe(401);
  });
});

describe("a user with a second factor", () => {
  it("is refused on protected routes with a password-only token (401 mfa_required)", async () => {
    for (const path of ["/v1/me/shops"]) {
      const res = await request(app)
        .get(path)
        .set("Authorization", await bearer(WITH_MFA, { aal: "aal1" }));
      expect(res.status).toBe(401);
      expect(res.headers["www-authenticate"]).toContain("insufficient_user_authentication");
      expect(problemSchema.parse(res.body).code).toBe("mfa_required");
    }
    const post = await request(app)
      .post("/v1/shops")
      .set("Authorization", await bearer(WITH_MFA, { aal: "aal1" }))
      .send({ name: "Shop", business_country: "PK", timezone: "Asia/Karachi" });
    expect(post.status).toBe(401);
    expect(problemSchema.parse(post.body).code).toBe("mfa_required");
  });

  it("is refused on a shop route too, before any shop lookup", async () => {
    const res = await request(app)
      .get("/v1/shops/55555555-5555-4555-8555-555555555555")
      .set("Authorization", await bearer(WITH_MFA, { aal: "aal1" }));
    expect(res.status).toBe(401);
    expect(problemSchema.parse(res.body).code).toBe("mfa_required");
  });

  it("passes with an aal2 token", async () => {
    const res = await request(app)
      .get("/v1/me/shops")
      .set("Authorization", await bearer(WITH_MFA, { aal: "aal2" }));
    expect(res.status).toBe(200);
  });

  it("can still read who it is and what is missing (so the app can ask for the code)", async () => {
    const me = await request(app)
      .get("/v1/me")
      .set("Authorization", await bearer(WITH_MFA, { aal: "aal1" }));
    expect(me.status).toBe(200);
    const sec = await request(app)
      .get("/v1/me/security")
      .set("Authorization", await bearer(WITH_MFA, { aal: "aal1" }));
    expect(sec.status).toBe(200);
    expect(securityResponseSchema.parse(sec.body)).toEqual({
      aal: "aal1",
      mfa_enrolled: true,
      email_verified: true,
      access_blocked: "mfa_required",
    });
  });
});

describe("a user without a second factor", () => {
  it("is not blocked and sees access_blocked null", async () => {
    expect(
      (
        await request(app)
          .get("/v1/me/shops")
          .set("Authorization", await bearer(PLAIN))
      ).status,
    ).toBe(200);
    const sec = await request(app)
      .get("/v1/me/security")
      .set("Authorization", await bearer(PLAIN));
    expect(securityResponseSchema.parse(sec.body).access_blocked).toBeNull();
  });
});

describe("unconfirmed email", () => {
  it("is refused on protected routes (403 email_not_verified)", async () => {
    const res = await request(app)
      .get("/v1/me/shops")
      .set("Authorization", await bearer(UNVERIFIED, { aal: "aal2" }));
    expect(res.status).toBe(403);
    expect(problemSchema.parse(res.body).code).toBe("email_not_verified");
  });

  it("can still read /v1/me and /v1/me/security", async () => {
    expect(
      (
        await request(app)
          .get("/v1/me")
          .set("Authorization", await bearer(UNVERIFIED))
      ).status,
    ).toBe(200);
    const sec = await request(app)
      .get("/v1/me/security")
      .set("Authorization", await bearer(UNVERIFIED));
    expect(securityResponseSchema.parse(sec.body).access_blocked).toBe("email_not_verified");
  });

  it("is allowed when the setting is off (local work only)", async () => {
    const res = await request(appEmailOff)
      .get("/v1/me/shops")
      .set("Authorization", await bearer(UNVERIFIED));
    expect(res.status).toBe(200);
  });
});

describe("order of checks", () => {
  it("a disabled account is refused as disabled, not as mfa or email", async () => {
    const res = await request(app)
      .get("/v1/me/shops")
      .set("Authorization", await bearer(DISABLED));
    expect(res.status).toBe(403);
    expect(problemSchema.parse(res.body).code).toBe("account_disabled");
  });

  it("the account facts are read from the database on every request", async () => {
    const before = store.securityReads;
    await request(app)
      .get("/v1/me/shops")
      .set("Authorization", await bearer(PLAIN));
    await request(app)
      .get("/v1/me/shops")
      .set("Authorization", await bearer(PLAIN));
    expect(store.securityReads - before).toBe(2);
  });

  it("turning a second factor on locks out an older password-only token at once", async () => {
    const LATER = "66666666-6666-4666-8666-666666666666";
    const token = await bearer(LATER, { aal: "aal1" });
    expect((await request(app).get("/v1/me/shops").set("Authorization", token)).status).toBe(200);
    store.mfaUsers.add(LATER);
    expect((await request(app).get("/v1/me/shops").set("Authorization", token)).status).toBe(401);
  });
});

describe("requireAal2 (for admin routes, phase 51 and later)", () => {
  it("demands aal2 even from a user who never enrolled", async () => {
    const mini = express();
    mini.use(requireAuth(verifier, createLogger("silent")));
    mini.use(loadSecurity(store));
    mini.get("/admin-test", requireAal2(), (_req, res) => {
      res.json({ ok: true });
    });
    mini.use(errorHandler(createLogger("silent")));
    const low = await request(mini)
      .get("/admin-test")
      .set("Authorization", await bearer(PLAIN, { aal: "aal1" }));
    expect(low.status).toBe(401);
    const high = await request(mini)
      .get("/admin-test")
      .set("Authorization", await bearer(PLAIN, { aal: "aal2" }));
    expect(high.status).toBe(200);
  });
});
