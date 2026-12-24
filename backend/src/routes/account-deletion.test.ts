import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  accountDeletionCancelledSchema,
  accountDeletionCurrentSchema,
  accountDeletionRequestedSchema,
  accountDeletionShopsSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { AccountDeletionService } from "../modules/account-deletion/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 160: the account deletion routes with a fake service. The database rules are tested in SQL (phase 159); here the person comes from the token only,
// starting needs the second factor (aal2), the answers are snake case and the refusals of the service reach the client.
const ISSUER = "https://example.supabase.co/auth/v1";
const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SHOP = "33333333-3333-4333-8333-333333333333";
const REQ = "44444444-4444-4444-8444-444444444444";
let sign: (sub: string, aal: "aal1" | "aal2") => Promise<string>;
let app: ReturnType<typeof createApp>;
let calls: string[];

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  const verifier = createJwksVerifier({
    getKey: createLocalJWKSet({ keys: [jwk] }),
    issuer: ISSUER,
  });
  sign = (sub, aal) =>
    new SignJWT({ role: "authenticated", email: "a@example.com", aal })
      .setProtectedHeader({ alg: "ES256", kid: "k1" })
      .setIssuedAt()
      .setIssuer(ISSUER)
      .setAudience("authenticated")
      .setExpirationTime("5m")
      .setSubject(sub)
      .sign(privateKey);
  (globalThis as { __verifier?: unknown }).__verifier = verifier;
});

beforeEach(() => {
  calls = [];
  const svc: AccountDeletionService = {
    current: async (u) => {
      calls.push(`current ${u}`);
      return {
        id: REQ,
        status: "pending",
        requestedAt: "2026-12-22T10:00:00Z",
        dueAt: "2027-01-05T10:00:00Z",
      };
    },
    soleOwnerShops: async (u) => {
      calls.push(`shops ${u}`);
      return [
        {
          shopId: SHOP,
          shopName: "Ali Store",
          candidates: [{ userId: OTHER, displayName: "Sara" }],
        },
      ];
    },
    request: async (u, b) => {
      calls.push(`request ${u} ${JSON.stringify(b)}`);
      return { id: REQ, dueAt: "2027-01-05T10:00:00Z" };
    },
    cancel: async (u) => {
      calls.push(`cancel ${u}`);
      if (u === OTHER)
        throw new HttpError(404, "no_pending_deletion", "There is no waiting deletion request");
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: (globalThis as { __verifier?: never }).__verifier as never,
    identityStore: new FakeIdentityStore(),
    accountDeletionService: svc,
  });
});

const base = "/v1/me/delete";
const as = async (
  user: string,
  aal: "aal1" | "aal2",
  method: "get" | "post",
  path: string,
  body?: unknown,
) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user, aal)}`);
  return body === undefined ? r : r.send(body as object);
};
const good = {
  choices: [{ shop_id: SHOP, choice: "transfer", new_owner_user_id: OTHER }],
  confirm: "DELETE",
};

describe("account deletion routes", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["get", ""],
      ["get", "/shops"],
      ["post", ""],
      ["post", "/cancel"],
    ] as const)
      expect((await request(app)[m](base + p)).status, p).toBe(401);
  });
  it("look and list shops need only the sign-in; the answers are snake case", async () => {
    const a = await as(ME, "aal1", "get", "");
    expect(a.status).toBe(200);
    expect(accountDeletionCurrentSchema.parse(a.body).request).toMatchObject({
      id: REQ,
      due_at: "2027-01-05T10:00:00Z",
    });
    const b = await as(ME, "aal1", "get", "/shops");
    expect(accountDeletionShopsSchema.parse(b.body).shops[0]).toMatchObject({
      shop_id: SHOP,
      candidates: [{ user_id: OTHER, display_name: "Sara" }],
    });
    expect(calls).toEqual([`current ${ME}`, `shops ${ME}`]);
  });
  it("starting needs the second factor: a password-only token is 401 mfa_required and the service is not called", async () => {
    const r = await as(ME, "aal1", "post", "", good);
    expect(r.status).toBe(401);
    expect(r.body.code ?? r.body.type).toContain("mfa_required");
    expect(calls).toEqual([]);
  });
  it("starting with the second factor: the person is the token's, the body goes to the service, 201", async () => {
    const r = await as(ME, "aal2", "post", "", good);
    expect(r.status).toBe(201);
    expect(accountDeletionRequestedSchema.parse(r.body).id).toBe(REQ);
    expect(calls[0]).toBe(`request ${ME} ${JSON.stringify(good)}`);
  });
  it("cancel needs only the sign-in; a service refusal reaches the client", async () => {
    expect(
      accountDeletionCancelledSchema.parse((await as(ME, "aal1", "post", "/cancel")).body),
    ).toEqual({ cancelled: true });
    const r = await as(OTHER, "aal1", "post", "/cancel");
    expect(r.status).toBe(404);
  });
});
