import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adminFlagChangeListSchema,
  adminFlagListSchema,
  adminFlagResultSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createFlagsAdminService, type FlagsAdminRepo } from "../modules/feature-flags/admin.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 148: the admin routes of the feature flags with a fake repo behind the real service. The roles are the database's job (tested in SQL); here the request shape, the person from the token only,
// the flag and scope rules, that a refusal of the database reaches the client, and that a change makes this process forget its kept flags.
const ISSUER = "https://example.supabase.co/auth/v1";
const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SHOP = "33333333-3333-4333-8333-333333333333";
const CID = "44444444-4444-4444-8444-444444444444";
let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let app: ReturnType<typeof createApp>;
let calls: string[];
let refreshed: number;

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

const forbidden = () => Promise.reject(new HttpError(403, "forbidden", "Not allowed"));
beforeEach(() => {
  calls = [];
  refreshed = 0;
  const repo: FlagsAdminRepo = {
    list: async (u) =>
      u === ADMIN
        ? [
            {
              flagKey: "country.enabled",
              scope: "country",
              scopeValue: "PK",
              enabled: true,
              note: null,
              updatedAt: "2026-12-22T10:00:00Z",
            },
            {
              flagKey: "old.removed_flag",
              scope: "global",
              scopeValue: null,
              enabled: false,
              note: null,
              updatedAt: "2026-12-22T10:00:00Z",
            },
          ]
        : forbidden(),
    changes: async (u, q) => {
      calls.push(`changes ${JSON.stringify(q)}`);
      return u === ADMIN
        ? [
            {
              id: CID,
              flagKey: "country.enabled",
              scope: "country",
              scopeValue: "PK",
              oldEnabled: null,
              newEnabled: true,
              reason: "launch",
              changedBy: ADMIN,
              changedAt: "2026-12-22T10:00:00Z",
            },
          ]
        : forbidden();
    },
    set: async (u, r) => {
      calls.push(`set ${u} ${JSON.stringify(r)}`);
      return u === ADMIN ? true : forbidden();
    },
    clear: async (u, r) => {
      calls.push(`clear ${u} ${JSON.stringify(r)}`);
      return u === ADMIN ? true : forbidden();
    },
  };
  const svc = createFlagsAdminService({
    repo,
    flags: {
      refresh: () => {
        refreshed++;
      },
    },
  });
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: new FakeIdentityStore(),
    flagsAdminService: svc,
  });
});

const base = "/v1/admin/feature-flags";
const as = async (user: string, method: "get" | "post", path: string, body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const good = {
  flag_key: "country.enabled",
  scope: "country",
  scope_value: "AE",
  enabled: true,
  reason: "Launch in the UAE",
};

describe("admin feature flag routes", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["get", "/"],
      ["get", "/changes"],
      ["post", "/set"],
      ["post", "/clear"],
    ] as const)
      expect((await request(app)[m](base + p)).status, p).toBe(401);
  });
  it("list: rows with `known`, and the definitions of the code list", async () => {
    const r = await as(ADMIN, "get", "/");
    expect(r.status).toBe(200);
    const body = adminFlagListSchema.parse(r.body);
    expect(body.flags.map((f) => [f.flag_key, f.known])).toEqual([
      ["country.enabled", true],
      ["old.removed_flag", false],
    ]);
    expect(body.definitions.map((d) => d.flag_key)).toContain("ai.merchant_assistant.enabled");
    expect((await as(OTHER, "get", "/")).status).toBe(403);
  });
  it("changes: the page size and the cursor are checked", async () => {
    const r = await as(ADMIN, "get", "/changes?limit=5");
    expect(adminFlagChangeListSchema.parse(r.body).changes[0]).toMatchObject({
      id: CID,
      reason: "launch",
    });
    expect(calls[0]).toBe('changes {"limit":5,"before":null}');
    for (const q of ["?limit=0", "?limit=101", "?before=today", `?user_id=${OTHER}`])
      expect((await as(ADMIN, "get", "/changes" + q)).status, q).toBe(422);
  });
  it("set: the person comes from the token, a change makes this process forget its kept flags", async () => {
    const r = await as(ADMIN, "post", "/set", good);
    expect(r.status).toBe(200);
    expect(adminFlagResultSchema.parse(r.body)).toEqual({ changed: true });
    expect(calls[0]).toBe(`set ${ADMIN} ${JSON.stringify(good)}`);
    expect(refreshed).toBe(1);
  });
  it("set: unknown flag, a scope the flag does not allow, a bad country or shop, no reason, extra keys: all 422 and nothing is written", async () => {
    const bad = [
      { ...good, flag_key: "nope.enabled" },
      { ...good, flag_key: "ai.company_assistant.enabled", scope: "shop", scope_value: SHOP },
      { ...good, scope_value: "ZZ" },
      { ...good, scope: "global" },
      {
        ...good,
        flag_key: "ai.merchant_assistant.enabled",
        scope: "shop",
        scope_value: "not-a-shop",
      },
      { ...good, reason: "   " },
      { ...good, reason: "x".repeat(301) },
      { ...good, enabled: "yes" },
      { ...good, user_id: OTHER },
    ];
    for (const b of bad)
      expect((await as(ADMIN, "post", "/set", b)).status, JSON.stringify(b)).toBe(422);
    expect(calls).toEqual([]);
    expect(refreshed).toBe(0);
  });
  it("set: a shop row and a global row are accepted for flags that allow them", async () => {
    expect(
      (
        await as(ADMIN, "post", "/set", {
          flag_key: "ai.merchant_assistant.enabled",
          scope: "shop",
          scope_value: SHOP,
          enabled: false,
          reason: "abuse",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await as(ADMIN, "post", "/set", {
          flag_key: "channel.whatsapp.enabled",
          scope: "global",
          scope_value: null,
          enabled: false,
          reason: "provider outage",
        })
      ).status,
    ).toBe(200);
  });
  it("clear: the same rules, the database refusal reaches the client, a refused change does not refresh", async () => {
    const c = {
      flag_key: "country.enabled",
      scope: "country",
      scope_value: "PK",
      reason: "back to the setting",
    };
    expect((await as(ADMIN, "post", "/clear", c)).status).toBe(200);
    expect(refreshed).toBe(1);
    expect((await as(OTHER, "post", "/clear", c)).status).toBe(403);
    expect((await as(OTHER, "post", "/set", good)).status).toBe(403);
    expect(refreshed).toBe(1);
    expect((await as(ADMIN, "post", "/clear", { ...c, enabled: true })).status).toBe(422);
  });
});
