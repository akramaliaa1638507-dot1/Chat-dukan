import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  convertRecommendationResponseSchema,
  listRecommendationsResponseSchema,
  recommendationSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type {
  RecommendationView,
  RecommendationsService,
} from "../modules/ai/recommendations/index.js";
import type { RefundView } from "../modules/refunds/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 124: the recommendation routes with a fake service. Permissions per route, the shop and the person from the membership only, strict bodies, answers in snake case.
// Written without running (express, supertest and jose were not installable where it was written): NOT run.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // all permissions
const READER = "22222222-2222-4222-8222-222222222222"; // payments.read only
const OUTSIDER = "44444444-4444-4444-8444-444444444444"; // member of another shop
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PAYMENT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const REFUND = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let app: ReturnType<typeof createApp>;
let calls: string[];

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

const rec = (over: Partial<RecommendationView> = {}): RecommendationView => ({
  id: ID,
  kind: "refund",
  orderId: ORDER,
  paymentId: PAYMENT,
  deliveryId: null,
  returnId: null,
  currency: "PKR",
  maxRefundableMinor: 5000,
  suggestedAmountMinor: 5000,
  reasonCode: "order_cancelled_after_payment",
  confidence: "high",
  rationale: "The order was cancelled after payment.",
  status: "open",
  statusReason: null,
  convertedToId: null,
  decidedAt: null,
  version: 1,
  createdAt: "2026-12-15T10:00:00.000Z",
  ...over,
});
const refund = (): RefundView => ({
  id: REFUND,
  paymentId: PAYMENT,
  orderId: ORDER,
  returnId: null,
  amountMinor: 5000,
  currency: "PKR",
  status: "requested",
  mode: "manual",
  reasonCode: "order_cancelled_after_payment",
  requestedBy: "merchant",
  decidedAt: null,
  statusReason: null,
  completedAt: null,
  version: 1,
  createdAt: "2026-12-15T10:05:00.000Z",
});

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(READER, shop, "staff", ["shop.read", "payments.read"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const recommendations: RecommendationsService = {
    list: async (u, s, i) => {
      calls.push(`list ${u} ${s} ${JSON.stringify(i)}`);
      return [rec()];
    },
    get: async (u, s, id) => {
      calls.push(`get ${u} ${s} ${id}`);
      return rec();
    },
    dismiss: async (u, s, id, i) => {
      calls.push(`dismiss ${u} ${s} ${id} ${JSON.stringify(i)}`);
      if (i.expectedVersion === 9) throw new HttpError(409, "version_conflict", "no");
      return rec({
        status: "dismissed",
        statusReason: i.reasonCode ?? null,
        version: 2,
        decidedAt: "2026-12-15T11:00:00.000Z",
      });
    },
    convert: async (u, s, id, i) => {
      calls.push(`convert ${u} ${s} ${id} ${JSON.stringify(i)}`);
      return {
        recommendation: rec({
          status: "converted",
          convertedToId: REFUND,
          version: 2,
          decidedAt: "2026-12-15T11:00:00.000Z",
        }),
        refund: refund(),
        created: !i.idempotencyKey.includes("repeat"),
      };
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    recommendationsService: recommendations,
  });
});

const base = `/v1/shops/${SHOP}/ai/recommendations`;
const as = async (user: string, method: "get" | "post", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const convertBody = { expected_version: 1, idempotency_key: "convert-key-0001" };

describe("recommendation routes: access", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["get", ""],
      ["get", `/${ID}`],
      ["post", `/${ID}/dismiss`],
      ["post", `/${ID}/convert`],
    ] as const)
      expect((await request(app)[m](base + p)).status, p).toBe(401);
  });
  it("reading needs payments.read; dismissing and converting need refunds.approve", async () => {
    expect((await as(READER, "get")).status).toBe(200);
    expect((await as(READER, "get", `/${ID}`)).status).toBe(200);
    expect((await as(READER, "post", `/${ID}/dismiss`, { expected_version: 1 })).status).toBe(403);
    expect((await as(READER, "post", `/${ID}/convert`, convertBody)).status).toBe(403);
    expect(calls.filter((c) => !c.startsWith("get") && !c.startsWith("list"))).toEqual([]);
  });
  it("a member of another shop gets nothing of this shop", async () => {
    for (const [m, p] of [
      ["get", ""],
      ["get", `/${ID}`],
      ["post", `/${ID}/dismiss`],
      ["post", `/${ID}/convert`],
    ] as const)
      expect([403, 404]).toContain(
        (await as(OUTSIDER, m, p, m === "post" ? convertBody : undefined)).status,
      );
    expect(calls).toEqual([]);
  });
});

describe("recommendation routes: read", () => {
  it("lists in snake case; the filters come from the query only and the shop and the person from the membership", async () => {
    const r = await as(OWNER, "get", `?status=open&order_id=${ORDER}&limit=10`);
    expect(r.status).toBe(200);
    expect(listRecommendationsResponseSchema.parse(r.body).recommendations[0]).toMatchObject({
      id: ID,
      payment_id: PAYMENT,
      suggested_amount_minor: 5000,
      status: "open",
    });
    expect(calls[0]).toBe(
      `list ${OWNER} ${SHOP} ${JSON.stringify({ status: "open", orderId: ORDER, limit: 10 })}`,
    );
  });
  it("an unknown filter, a bad status or a shop id in the query is a 422", async () => {
    for (const q of ["?shop_id=" + OTHER_SHOP, "?status=deleted", "?limit=0", "?order_id=x"])
      expect((await as(OWNER, "get", q)).status, q).toBe(422);
    expect(calls).toEqual([]);
  });
  it("get returns one; an odd id is a 404", async () => {
    expect(recommendationSchema.parse((await as(OWNER, "get", `/${ID}`)).body).id).toBe(ID);
    expect((await as(OWNER, "get", "/not-an-id")).status).toBe(404);
  });
});

describe("recommendation routes: dismiss and convert", () => {
  it("dismiss passes the version and the reason code and answers with the new state", async () => {
    const r = await as(OWNER, "post", `/${ID}/dismiss`, {
      expected_version: 1,
      reason_code: "not_needed",
    });
    expect(r.status).toBe(200);
    expect(recommendationSchema.parse(r.body)).toMatchObject({
      status: "dismissed",
      status_reason: "not_needed",
      version: 2,
    });
    expect(calls[0]).toBe(
      `dismiss ${OWNER} ${SHOP} ${ID} ${JSON.stringify({ expectedVersion: 1, reasonCode: "not_needed" })}`,
    );
  });
  it("a version conflict from the service is a 409", async () => {
    expect((await as(OWNER, "post", `/${ID}/dismiss`, { expected_version: 9 })).status).toBe(409);
  });
  it("convert is a 201 with the recommendation and its refund request, and a 200 on a repeat", async () => {
    const r = await as(OWNER, "post", `/${ID}/convert`, {
      ...convertBody,
      amount_minor: 2500,
      reason_code: "goodwill",
    });
    expect(r.status).toBe(201);
    expect(convertRecommendationResponseSchema.parse(r.body)).toMatchObject({
      created: true,
      recommendation: { status: "converted", converted_to_id: REFUND },
      refund: { id: REFUND, status: "requested", requested_by: "merchant" },
    });
    expect(calls[0]).toBe(
      `convert ${OWNER} ${SHOP} ${ID} ${JSON.stringify({ expectedVersion: 1, amountMinor: 2500, reasonCode: "goodwill", idempotencyKey: "convert-key-0001" })}`,
    );
    const again = await as(OWNER, "post", `/${ID}/convert`, {
      ...convertBody,
      idempotency_key: "convert-repeat-1",
    });
    expect(again.status).toBe(200);
    expect(again.body.created).toBe(false);
  });
  it("a status, a ceiling, a currency, a payment, a person, a shop or any unknown key is a 422 and reaches no service", async () => {
    const bad = [
      { ...convertBody, status: "converted" },
      { ...convertBody, max_refundable_minor: 99999 },
      { ...convertBody, currency: "USD" },
      { ...convertBody, payment_id: PAYMENT },
      { ...convertBody, decided_by: OWNER },
      { ...convertBody, shop_id: OTHER_SHOP },
      { ...convertBody, amount_minor: 0 },
      { ...convertBody, reason_code: "because" },
      { expected_version: 1 },
      { idempotency_key: "convert-key-0001" },
    ];
    for (const b of bad)
      expect((await as(OWNER, "post", `/${ID}/convert`, b)).status, JSON.stringify(b)).toBe(422);
    for (const b of [
      {},
      { expected_version: 1, reason_code: "free text" },
      { expected_version: 1, status: "open" },
    ])
      expect((await as(OWNER, "post", `/${ID}/dismiss`, b)).status, JSON.stringify(b)).toBe(422);
    expect(calls).toEqual([]);
  });
});
