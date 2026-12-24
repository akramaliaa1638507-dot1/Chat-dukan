import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  listRefundsResponseSchema,
  openRefundResponseSchema,
  refundSchema,
  completeRefundResponseSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { RefundView, RefundsService } from "../modules/refunds/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 114: the refund routes with a fake service. Permissions per route, the shop and the person from the membership only, strict bodies, answers in snake case.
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

const view = (over: Partial<RefundView> = {}): RefundView => ({
  id: ID,
  paymentId: PAYMENT,
  orderId: ORDER,
  returnId: null,
  amountMinor: 1000,
  currency: "PKR",
  status: "requested",
  mode: "manual",
  reasonCode: "item_damaged",
  requestedBy: "merchant",
  decidedAt: null,
  statusReason: null,
  completedAt: null,
  version: 1,
  createdAt: "2026-12-11T00:00:00.000Z",
  ...over,
});

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(READER, shop, "staff", ["shop.read", "payments.read"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const refunds: RefundsService = {
    open: async (by, s, paymentId, b) => {
      calls.push(`open ${JSON.stringify(by)} ${s} ${paymentId} ${JSON.stringify(b)}`);
      return { refund: view(), created: !JSON.stringify(b).includes("repeat") };
    },
    get: async (u, s, id) => {
      calls.push(`get ${u} ${s} ${id}`);
      return view();
    },
    listForPayment: async (u, s, id) => {
      calls.push(`listP ${u} ${s} ${id}`);
      return [view()];
    },
    listForOrder: async (u, s, id) => {
      calls.push(`listO ${u} ${s} ${id}`);
      return [view()];
    },
    openIn: async () => {
      throw new Error("not used by the routes");
    },
    listByStatus: async (u, s, st, l) => {
      calls.push(`listS ${u} ${s} ${st.join("+")} ${l ?? "-"}`);
      return [view()];
    },
    approve: async (u, s, id, b) => {
      calls.push(`approve ${u} ${s} ${id} ${JSON.stringify(b)}`);
      return view({ status: "approved", version: 2, decidedAt: "2026-12-11T01:00:00.000Z" });
    },
    reject: async (u, s, id, b) => {
      calls.push(`reject ${u} ${s} ${id} ${JSON.stringify(b)}`);
      return view({ status: "rejected", statusReason: "no", version: 2 });
    },
    complete: async (u, s, id, b) => {
      calls.push(`complete ${u} ${s} ${id} ${JSON.stringify(b)}`);
      return {
        refund: view({ status: "completed", version: 3 }),
        payment: { status: "partially_refunded", refundedMinor: 1000 },
      };
    },
    fail: async (by, s, id, b) => {
      calls.push(`fail ${JSON.stringify(by)} ${s} ${id} ${JSON.stringify(b)}`);
      if ((b as { reason?: string }).reason === "boom")
        throw new HttpError(409, "invalid_transition", "no");
      return view({ status: "failed", statusReason: "x", version: 3 });
    },
    openForCancelledOrder: async () => {
      throw new Error("the merchant routes never run the cancelled order step");
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    refundsService: refunds,
  });
});

const base = `/v1/shops/${SHOP}/refunds`;
const as = async (user: string, method: "get" | "post", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const open = {
  payment_id: PAYMENT,
  amount_minor: 1000,
  reason_code: "item_damaged",
  idempotency_key: "ref-key-0001",
};

describe("refund routes: access", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", `?order_id=${ORDER}`],
      ["get", `/${ID}`],
      ["post", `/${ID}/approve`],
      ["post", `/${ID}/reject`],
      ["post", `/${ID}/complete`],
      ["post", `/${ID}/fail`],
    ] as const)
      expect((await request(app)[m](base + p)).status, p).toBe(401);
  });
  it("reading needs payments.read; every change needs refunds.approve", async () => {
    expect((await as(READER, "get", `/${ID}`)).status).toBe(200);
    expect((await as(READER, "get", `?payment_id=${PAYMENT}`)).status).toBe(200);
    expect((await as(READER, "post", "", open)).status).toBe(403);
    for (const [p, b] of [
      ["approve", { expected_version: 1 }],
      ["reject", { expected_version: 1, reason: "x" }],
      ["complete", { expected_version: 2, money_returned: true }],
      ["fail", { expected_version: 2, reason: "x" }],
    ] as const)
      expect((await as(READER, "post", `/${ID}/${p}`, b)).status, p).toBe(403);
    expect(calls.filter((c) => !c.startsWith("get") && !c.startsWith("list"))).toEqual([]);
  });
  it("a member of another shop gets nothing of this shop", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", `/${ID}`],
      ["post", `/${ID}/approve`],
    ] as const)
      expect([403, 404]).toContain(
        (await as(OUTSIDER, m, p, m === "post" ? open : undefined)).status,
      );
    expect(calls).toEqual([]);
  });
});

describe("refund routes: open and read", () => {
  it("201 with the refund in snake case; the shop and the person come from the membership; the payment from the body only as an id", async () => {
    const r = await as(OWNER, "post", "", open);
    expect(r.status).toBe(201);
    expect(openRefundResponseSchema.parse(r.body)).toMatchObject({
      created: true,
      refund: {
        id: ID,
        payment_id: PAYMENT,
        order_id: ORDER,
        amount_minor: 1000,
        status: "requested",
        mode: "manual",
        requested_by: "merchant",
      },
    });
    expect(calls[0]).toBe(
      `open {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${PAYMENT} ${JSON.stringify({ amountMinor: 1000, reasonCode: "item_damaged", idempotencyKey: "ref-key-0001" })}`,
    );
  });
  it("a repeated request is a 200 with the same refund", async () => {
    const r = await as(OWNER, "post", "", { ...open, idempotency_key: "ref-repeat-1" });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(false);
  });
  it("a status, a mode, a currency, an order, a person, a shop or any unknown key is a 422 and reaches no service", async () => {
    const bad = [
      { ...open, status: "approved" },
      { ...open, mode: "gateway" },
      { ...open, currency: "USD" },
      { ...open, order_id: ORDER },
      { ...open, requested_by: "ai" },
      { ...open, shop_id: OTHER_SHOP },
      { ...open, amount_minor: 0 },
      { ...open, amount_minor: 1.5 },
      { ...open, reason_code: "because" },
      { ...open, idempotency_key: "short" },
      { ...open, payment_id: "x" },
      {},
    ];
    for (const b of bad)
      expect((await as(OWNER, "post", "", b)).status, JSON.stringify(b)).toBe(422);
    expect(calls).toEqual([]);
  });
  it("get returns one refund; an odd id is a 404", async () => {
    const r = await as(OWNER, "get", `/${ID}`);
    expect(refundSchema.parse(r.body)).toMatchObject({ id: ID, status: "requested" });
    for (const k of ["idempotency_key", "external_refund_id", "decided_by"])
      expect(Object.keys(r.body)).not.toContain(k);
    expect((await as(OWNER, "get", "/not-a-uuid")).status).toBe(404);
    expect(calls).toEqual([`get ${OWNER} ${SHOP} ${ID}`]);
  });
  it("the list needs exactly a payment id or exactly an order id", async () => {
    expect(
      listRefundsResponseSchema.parse((await as(OWNER, "get", `?payment_id=${PAYMENT}`)).body)
        .refunds,
    ).toHaveLength(1);
    expect(
      listRefundsResponseSchema.parse((await as(OWNER, "get", `?order_id=${ORDER}`)).body).refunds,
    ).toHaveLength(1);
    expect(calls).toEqual([`listP ${OWNER} ${SHOP} ${PAYMENT}`, `listO ${OWNER} ${SHOP} ${ORDER}`]);
    for (const q of [
      "",
      "?payment_id=x",
      `?payment_id=${PAYMENT}&order_id=${ORDER}`,
      `?shop_id=${OTHER_SHOP}`,
      `?payment_id=${PAYMENT}&status=approved`,
    ])
      expect((await as(OWNER, "get", q)).status, q).toBe(422);
  });
  it("the list can also ask for the shop's refunds by status, with a limit (phase 127)", async () => {
    const r = await as(OWNER, "get", "?status=approved,processing&limit=20");
    expect(r.status).toBe(200);
    expect(listRefundsResponseSchema.parse(r.body).refunds).toHaveLength(1);
    expect(calls).toEqual([`listS ${OWNER} ${SHOP} approved+processing 20`]);
  });
  it("the list refuses no filter, two filters, an unknown status, a bad limit and a shop id", async () => {
    for (const q of [
      "",
      `?status=requested&payment_id=${PAYMENT}`,
      `?order_id=${ORDER}&payment_id=${PAYMENT}`,
      "?status=deleted",
      "?status=",
      "?status=requested,approved,rejected,processing,completed,failed,requested",
      "?status=requested&limit=0",
      "?status=requested&limit=51",
      `?status=requested&shop_id=${PAYMENT}`,
    ]) {
      expect((await as(OWNER, "get", q)).status, q).toBe(422);
    }
    expect(calls).toEqual([]);
  });
});

describe("refund routes: decisions", () => {
  it("approve takes only the version", async () => {
    const r = await as(OWNER, "post", `/${ID}/approve`, { expected_version: 1 });
    expect(refundSchema.parse(r.body)).toMatchObject({ status: "approved", version: 2 });
    expect(calls[0]).toBe(`approve ${OWNER} ${SHOP} ${ID} {"expectedVersion":1}`);
    for (const b of [{}, { expected_version: 0 }, { expected_version: 1, status: "completed" }])
      expect((await as(OWNER, "post", `/${ID}/approve`, b)).status, JSON.stringify(b)).toBe(422);
  });
  it("reject and fail need a reason", async () => {
    for (const p of ["reject", "fail"]) {
      expect((await as(OWNER, "post", `/${ID}/${p}`, { expected_version: 1 })).status, p).toBe(422);
      expect(
        (await as(OWNER, "post", `/${ID}/${p}`, { expected_version: 1, reason: "  " })).status,
        p,
      ).toBe(422);
      expect(
        (await as(OWNER, "post", `/${ID}/${p}`, { expected_version: 1, reason: "no" })).status,
        p,
      ).toBe(200);
    }
    expect(calls[0]).toBe(`reject ${OWNER} ${SHOP} ${ID} {"expectedVersion":1,"reason":"no"}`);
    expect(calls[1]).toBe(
      `fail {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${ID} {"expectedVersion":1,"reason":"no"}`,
    );
  });
  it("complete needs the merchant's statement `true`, and answers with the refund and the payment's new state", async () => {
    for (const b of [
      { expected_version: 2 },
      { expected_version: 2, money_returned: false },
      { expected_version: 2, money_returned: "yes" },
    ])
      expect((await as(OWNER, "post", `/${ID}/complete`, b)).status, JSON.stringify(b)).toBe(422);
    const r = await as(OWNER, "post", `/${ID}/complete`, {
      expected_version: 2,
      money_returned: true,
    });
    expect(r.status).toBe(200);
    expect(completeRefundResponseSchema.parse(r.body)).toMatchObject({
      refund: { status: "completed" },
      payment: { status: "partially_refunded", refunded_minor: 1000 },
    });
    expect(calls).toEqual([
      `complete ${OWNER} ${SHOP} ${ID} {"expectedVersion":2,"moneyReturned":true}`,
    ]);
  });
  it("a refusal of the service is passed on as its problem answer", async () => {
    const r = await as(OWNER, "post", `/${ID}/fail`, { expected_version: 1, reason: "boom" });
    expect(r.status).toBe(409);
    expect(r.body.code ?? r.body.type).toBeDefined();
  });
});
