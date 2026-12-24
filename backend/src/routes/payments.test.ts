import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  listPaymentsResponseSchema,
  openPaymentResponseSchema,
  paymentSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type {
  PaymentGatewayService,
  PaymentView,
  PaymentsService,
} from "../modules/payments/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 106: the payment routes with a fake service. Permissions per route, the shop and the person from the membership only, strict bodies, answers in snake case.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // all permissions
const READER = "22222222-2222-4222-8222-222222222222"; // payments.read only
const REVIEWER = "33333333-3333-4333-8333-333333333333"; // payments.review only
const OUTSIDER = "44444444-4444-4444-8444-444444444444"; // member of another shop
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PAYMENT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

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

const view = (over: Partial<PaymentView> = {}): PaymentView => ({
  id: PAYMENT,
  orderId: ORDER,
  methodKey: "manual_wallet",
  providerKey: "easypaisa",
  amountMinor: 5300,
  currency: "PKR",
  status: "pending",
  verificationLevel: "none",
  referenceClaimed: null,
  claimedAmountMinor: null,
  claimedPaidAt: null,
  proofFlags: [],
  proofReceivedAt: null,
  hasProofPicture: false,
  statusReason: null,
  refundedMinor: 0,
  confirmedAt: null,
  expiresAt: "2026-12-08T00:00:00.000Z",
  version: 1,
  createdAt: "2026-12-07T00:00:00.000Z",
  paymentLinkUrl: null,
  ...over,
});

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(READER, shop, "staff", ["shop.read", "payments.read"]);
  ids.addMembership(REVIEWER, shop, "staff", ["shop.read", "payments.review"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const payments: PaymentsService = {
    open: async (by, s, orderId, b) => {
      calls.push(`open ${JSON.stringify(by)} ${s} ${orderId} ${JSON.stringify(b)}`);
      return { payment: view(), created: !JSON.stringify(b).includes("repeat") };
    },
    get: async (u, s, id) => {
      calls.push(`get ${u} ${s} ${id}`);
      return view();
    },
    listForOrder: async (u, s, id) => {
      calls.push(`list ${u} ${s} ${id}`);
      return [view()];
    },
    recordProof: async () => {
      throw new Error("the merchant routes never record a customer's proof");
    },
    recordProofFromMedia: async () => {
      throw new Error("the merchant routes never record a customer's proof");
    },
    review: async (u, s, id, b) => {
      calls.push(`review ${u} ${s} ${id} ${JSON.stringify(b)}`);
      if ((b as { reason?: string }).reason === "boom")
        throw new HttpError(409, "invalid_transition", "no");
      return view({
        status: "confirmed",
        verificationLevel: "merchant_confirmed",
        version: 3,
        confirmedAt: "2026-12-07T01:00:00.000Z",
      });
    },
    cancel: async (by, s, id, b) => {
      calls.push(`cancel ${JSON.stringify(by)} ${s} ${id} ${JSON.stringify(b)}`);
      return view({ status: "cancelled", statusReason: "order cancelled", version: 2 });
    },
    expireDue: async () => {
      throw new Error("the merchant routes never run the expiry");
    },
    cancelForOrder: async () => {
      throw new Error("the merchant routes never cancel by order");
    },
    confirmCodForDelivery: async () => {
      throw new Error("the merchant routes never confirm a cash on delivery payment");
    },
    recordProofForPicture: async () => {
      throw new Error("the merchant routes never take a picture as a proof");
    },
  };
  const gateway: PaymentGatewayService = {
    createLink: async (by, s, id, b) => {
      calls.push(`link ${JSON.stringify(by)} ${s} ${id} ${JSON.stringify(b)}`);
      return view({
        methodKey: "gateway_link",
        paymentLinkUrl: "https://pay.example.test/l/abc",
        version: 2,
      });
    },
    applyGatewayEvent: async () => {
      throw new Error("the merchant routes never apply a gateway event");
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    paymentsService: payments,
    paymentGatewayService: gateway,
  });
});

const base = `/v1/shops/${SHOP}/payments`;
const as = async (user: string, method: "get" | "post", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const open = {
  order_id: ORDER,
  method_key: "manual_wallet",
  idempotency_key: "pay-key-0001",
  provider_key: "easypaisa",
};

describe("payment routes: access", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", `?order_id=${ORDER}`],
      ["get", `/${PAYMENT}`],
      ["post", `/${PAYMENT}/review`],
      ["post", `/${PAYMENT}/cancel`],
      ["post", `/${PAYMENT}/link`],
    ] as const)
      expect((await request(app)[m](base + (p.startsWith("?") ? p : p))).status, p).toBe(401);
  });
  it("reading needs payments.read; opening, reviewing and cancelling need payments.review", async () => {
    expect((await as(READER, "get", `/${PAYMENT}`)).status).toBe(200);
    expect((await as(READER, "get", `?order_id=${ORDER}`)).status).toBe(200);
    expect((await as(READER, "post", "", open)).status).toBe(403);
    expect(
      (await as(READER, "post", `/${PAYMENT}/review`, { decision: "confirm", expected_version: 2 }))
        .status,
    ).toBe(403);
    expect(
      (await as(READER, "post", `/${PAYMENT}/cancel`, { expected_version: 1, reason: "x" })).status,
    ).toBe(403);
    expect((await as(REVIEWER, "get", `/${PAYMENT}`)).status).toBe(403);
    expect((await as(READER, "post", `/${PAYMENT}/link`, {})).status).toBe(403);
    expect(
      (
        await as(REVIEWER, "post", `/${PAYMENT}/review`, {
          decision: "confirm",
          expected_version: 2,
        })
      ).status,
    ).toBe(200);
    expect(
      calls.filter((c) => !c.startsWith("get") && !c.startsWith("list") && !c.startsWith("review")),
    ).toEqual([]);
  });
  it("a member of another shop gets nothing of this shop", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", `/${PAYMENT}`],
      ["post", `/${PAYMENT}/review`],
    ] as const)
      expect([403, 404]).toContain(
        (await as(OUTSIDER, m, p, m === "post" ? open : undefined)).status,
      );
    expect(calls).toEqual([]);
  });
});

describe("payment routes: open and read", () => {
  it("201 with the payment in snake case; the shop and the person come from the membership; the order comes from the body only as an id", async () => {
    const r = await as(OWNER, "post", "", open);
    expect(r.status).toBe(201);
    expect(openPaymentResponseSchema.parse(r.body)).toMatchObject({
      created: true,
      payment: {
        id: PAYMENT,
        order_id: ORDER,
        amount_minor: 5300,
        status: "pending",
        verification_level: "none",
        has_proof_picture: false,
      },
    });
    expect(calls[0]).toBe(
      `open {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${ORDER} ${JSON.stringify({ methodKey: "manual_wallet", idempotencyKey: "pay-key-0001", providerKey: "easypaisa" })}`,
    );
  });
  it("a repeated request is a 200 with the same payment", async () => {
    const r = await as(OWNER, "post", "", { ...open, idempotency_key: "pay-repeat-1" });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(false);
  });
  it("a status, a level, an amount, a currency, a person, a shop or any unknown key is a 422 and reaches no service", async () => {
    const bad = [
      { ...open, status: "confirmed" },
      { ...open, verification_level: "merchant_confirmed" },
      { ...open, amount_minor: 1 },
      { ...open, currency: "USD" },
      { ...open, shop_id: OTHER_SHOP },
      { ...open, user_id: OWNER },
      { ...open, method_key: "card" },
      { ...open, idempotency_key: "short" },
      { ...open, order_id: "x" },
      {},
    ];
    for (const b of bad)
      expect((await as(OWNER, "post", "", b)).status, JSON.stringify(b)).toBe(422);
    expect(calls).toEqual([]);
  });
  it("get returns one payment, without a picture id, a key or the confirming person; an odd id is a 404", async () => {
    const r = await as(OWNER, "get", `/${PAYMENT}`);
    expect(paymentSchema.parse(r.body)).toMatchObject({ id: PAYMENT, has_proof_picture: false });
    for (const k of ["proof_media_id", "idempotency_key", "confirmed_by"])
      expect(Object.keys(r.body)).not.toContain(k);
    expect((await as(OWNER, "get", "/not-a-uuid")).status).toBe(404);
    expect(calls).toEqual([`get ${OWNER} ${SHOP} ${PAYMENT}`]);
  });
  it("the list needs exactly an order id", async () => {
    const r = await as(OWNER, "get", `?order_id=${ORDER}`);
    expect(listPaymentsResponseSchema.parse(r.body).payments).toHaveLength(1);
    expect(calls[0]).toBe(`list ${OWNER} ${SHOP} ${ORDER}`);
    for (const q of [
      "",
      "?order_id=x",
      `?order_id=${ORDER}&status=confirmed`,
      `?shop_id=${OTHER_SHOP}`,
    ])
      expect((await as(OWNER, "get", q)).status, q).toBe(422);
  });
});

describe("payment routes: review and cancel", () => {
  it("confirm takes the version and may acknowledge the warnings; the answer is the payment with its level and time", async () => {
    const r = await as(OWNER, "post", `/${PAYMENT}/review`, {
      decision: "confirm",
      expected_version: 2,
      acknowledge_flags: true,
    });
    expect(r.status).toBe(200);
    expect(paymentSchema.parse(r.body)).toMatchObject({
      status: "confirmed",
      verification_level: "merchant_confirmed",
      version: 3,
    });
    expect(calls[0]).toBe(
      `review ${OWNER} ${SHOP} ${PAYMENT} {"decision":"confirm","expectedVersion":2,"acknowledgeFlags":true}`,
    );
  });
  it("reject needs a reason and sends it with the version", async () => {
    await as(OWNER, "post", `/${PAYMENT}/review`, {
      decision: "reject",
      expected_version: 2,
      reason: "amount is wrong",
    });
    expect(calls[0]).toBe(
      `review ${OWNER} ${SHOP} ${PAYMENT} {"decision":"reject","expectedVersion":2,"reason":"amount is wrong"}`,
    );
  });
  it("cancel sends the merchant as the verified person, with the reason", async () => {
    const r = await as(OWNER, "post", `/${PAYMENT}/cancel`, {
      expected_version: 1,
      reason: "order cancelled",
    });
    expect(paymentSchema.parse(r.body)).toMatchObject({
      status: "cancelled",
      status_reason: "order cancelled",
    });
    expect(calls[0]).toBe(
      `cancel {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${PAYMENT} {"expectedVersion":1,"reason":"order cancelled"}`,
    );
  });
  it("bodies are strict: the version is needed, a reason is needed to reject or cancel, a level or a status is refused", async () => {
    for (const [p, b] of [
      ["review", {}],
      ["review", { decision: "confirm" }],
      ["review", { decision: "confirm", expected_version: 0 }],
      ["review", { decision: "reject", expected_version: 1 }],
      ["review", { decision: "refund", expected_version: 1 }],
      [
        "review",
        { decision: "confirm", expected_version: 1, verification_level: "provider_confirmed" },
      ],
      ["review", { decision: "confirm", expected_version: 1, status: "confirmed" }],
      ["cancel", { expected_version: 1 }],
      ["cancel", { reason: "x" }],
      ["cancel", { expected_version: 1, reason: "x", status: "failed" }],
    ] as const) {
      expect(
        (await as(OWNER, "post", `/${PAYMENT}/${p}`, b)).status,
        `${p} ${JSON.stringify(b)}`,
      ).toBe(422);
    }
    expect(calls).toEqual([]);
  });
  it("the refusals of the service reach the client as they are; a customer's proof has no route", async () => {
    const r = await as(OWNER, "post", `/${PAYMENT}/review`, {
      decision: "reject",
      expected_version: 1,
      reason: "boom",
    });
    expect(r.status).toBe(409);
    for (const p of [
      "/proof",
      `/${PAYMENT}/proof`,
      `/${PAYMENT}/confirm`,
      `/${PAYMENT}/refund`,
      `/${PAYMENT}/expire`,
    ])
      expect([404, 405]).toContain((await as(OWNER, "post", p, {})).status);
  });
  it("the checkout link is asked from the gateway service as the merchant; the body may only carry the version", async () => {
    const r = await as(OWNER, "post", `/${PAYMENT}/link`, { expected_version: 1 });
    expect(r.status).toBe(200);
    expect(paymentSchema.parse(r.body)).toMatchObject({
      payment_link_url: "https://pay.example.test/l/abc",
      version: 2,
    });
    expect(calls[0]).toBe(
      `link {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${PAYMENT} {"expectedVersion":1}`,
    );
    await as(OWNER, "post", `/${PAYMENT}/link`, {});
    expect(calls[1]).toBe(`link {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${PAYMENT} {}`);
    const n = calls.length;
    for (const b of [
      { expected_version: 0 },
      { status: "confirmed" },
      { link: "https://evil.test" },
      { amount_minor: 1 },
    ])
      expect((await as(OWNER, "post", `/${PAYMENT}/link`, b)).status, JSON.stringify(b)).toBe(422);
    expect((await as(OWNER, "post", "/not-a-uuid/link", {})).status).toBe(404);
    expect(calls.length).toBe(n);
  });
  it("answers are never cached", async () => {
    expect((await as(OWNER, "get", `/${PAYMENT}`)).headers["cache-control"]).toMatch(/no-store/);
  });
});
