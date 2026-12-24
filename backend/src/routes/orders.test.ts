import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  acceptanceResponseSchema,
  createOrderResponseSchema,
  orderSchema,
  submitOrderResponseSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { OrderAcceptanceService, OrderView, OrdersService } from "../modules/orders/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 102: the order routes with fake services. Permissions per route, the shop and the person from the membership only, strict bodies, answers in snake case.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // all permissions
const READER = "22222222-2222-4222-8222-222222222222"; // orders.read only
const APPROVER = "33333333-3333-4333-8333-333333333333"; // orders.approve only
const OUTSIDER = "44444444-4444-4444-8444-444444444444"; // member of another shop
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CUSTOMER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const VARIANT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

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

const view = (over: Partial<OrderView> = {}): OrderView => ({
  id: ORDER,
  orderNumber: 7,
  status: "draft",
  currency: "PKR",
  customerId: CUSTOMER,
  version: 1,
  placedByType: "merchant",
  createdAt: "2026-12-06T00:00:00.000Z",
  subtotalMinor: 5000,
  discountMinor: 0,
  deliveryFeeMinor: 0,
  taxMinor: 0,
  totalMinor: 5000,
  shippingAddress: { city: "Lahore" },
  customerSnapshot: { name: "Ayesha" },
  items: [
    {
      variantId: VARIANT,
      productName: "Shirt",
      variantName: "L",
      sku: null,
      unitPriceMinor: 2500,
      quantity: 2,
      lineTotalMinor: 5000,
    },
  ],
  ...over,
});

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(READER, shop, "staff", ["shop.read", "orders.read"]);
  ids.addMembership(APPROVER, shop, "staff", ["shop.read", "orders.approve"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const orders: OrdersService = {
    createDraft: async (u, s, b) => {
      calls.push(`create ${u} ${s.id} ${JSON.stringify(b)}`);
      return { order: view(), created: !JSON.stringify(b).includes("repeat") };
    },
    get: async (u, s, id) => {
      calls.push(`get ${u} ${s.id} ${id}`);
      return view();
    },
    submitForConfirmation: async (u, s, id, b) => {
      calls.push(`submit ${u} ${s.id} ${id} ${JSON.stringify(b)}`);
      return {
        order: view({ status: "awaiting_confirmation", version: 2 }),
        priceChanged: true,
        confirmationPath: "awaiting_approval",
      };
    },
  };
  const acceptance: OrderAcceptanceService = {
    confirm: async () => {
      throw new Error("the merchant routes never confirm for the customer");
    },
    approve: async (u, s, id, b) => {
      calls.push(`approve ${u} ${s} ${id} ${JSON.stringify(b)}`);
      return { order: view({ status: "accepted", version: 4 }), heldLines: 1 };
    },
    cancel: async (by, s, id, b) => {
      calls.push(`cancel ${JSON.stringify(by)} ${s} ${id} ${JSON.stringify(b)}`);
      if ((b as { reason: string }).reason === "boom")
        throw new HttpError(409, "invalid_transition", "no");
      return { order: view({ status: "cancelled", version: 5 }), heldLines: 0 };
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    ordersService: orders,
    orderAcceptanceService: acceptance,
  });
});

const base = `/v1/shops/${SHOP}/orders`;
const as = async (user: string, method: "get" | "post", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const good = {
  customer_id: CUSTOMER,
  idempotency_key: "key-0000001",
  lines: [{ variant_id: VARIANT, quantity: 2 }],
  address_id: null,
  pickup: true,
};

describe("order routes: access", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", `/${ORDER}`],
      ["post", `/${ORDER}/submit`],
      ["post", `/${ORDER}/approve`],
      ["post", `/${ORDER}/cancel`],
    ] as const)
      expect((await request(app)[m](base + p)).status, p).toBe(401);
  });
  it("each route needs its own permission", async () => {
    expect((await as(READER, "post", "", good)).status).toBe(403);
    expect((await as(READER, "post", `/${ORDER}/submit`, { expected_version: 1 })).status).toBe(
      403,
    );
    expect((await as(READER, "post", `/${ORDER}/approve`, { expected_version: 1 })).status).toBe(
      403,
    );
    expect(
      (await as(READER, "post", `/${ORDER}/cancel`, { expected_version: 1, reason: "x" })).status,
    ).toBe(403);
    expect((await as(READER, "get", `/${ORDER}`)).status).toBe(200);
    expect((await as(APPROVER, "get", `/${ORDER}`)).status).toBe(403);
    expect((await as(APPROVER, "post", `/${ORDER}/approve`, { expected_version: 1 })).status).toBe(
      200,
    );
    expect(
      (await as(APPROVER, "post", `/${ORDER}/cancel`, { expected_version: 1, reason: "x" })).status,
    ).toBe(403);
    expect(calls.filter((c) => !c.startsWith("get") && !c.startsWith("approve"))).toEqual([]);
  });
  it("a member of another shop gets nothing of this shop", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", `/${ORDER}`],
      ["post", `/${ORDER}/approve`],
    ] as const)
      expect([403, 404]).toContain(
        (await as(OUTSIDER, m, p, m === "post" ? good : undefined)).status,
      );
    expect(calls).toEqual([]);
  });
});

describe("order routes: create", () => {
  it("201 with the order in snake case; the shop and the person come from the membership; the body is mapped to the service", async () => {
    const r = await as(OWNER, "post", "", {
      ...good,
      discount_minor: 100,
      delivery_fee_minor: 50,
      source_channel_key: "whatsapp",
    });
    expect(r.status).toBe(201);
    const out = createOrderResponseSchema.parse(r.body);
    expect(out).toMatchObject({
      created: true,
      order: {
        id: ORDER,
        order_number: 7,
        status: "draft",
        total_minor: 5000,
        items: [{ variant_id: VARIANT, line_total_minor: 5000 }],
      },
    });
    expect(calls[0]).toBe(
      `create ${OWNER} ${SHOP} ${JSON.stringify({ customerId: CUSTOMER, idempotencyKey: "key-0000001", lines: [{ variantId: VARIANT, quantity: 2 }], addressId: null, pickup: true, discountMinor: 100, deliveryFeeMinor: 50, sourceChannelKey: "whatsapp" })}`,
    );
  });
  it("a repeated request is a 200 with the same order", async () => {
    const r = await as(OWNER, "post", "", { ...good, idempotency_key: "key-repeat-1" });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(false);
  });
  it("a price, a total, a status, a person, a shop or any unknown key is a 422 and reaches no service", async () => {
    const bad = [
      { ...good, total_minor: 1 },
      { ...good, status: "accepted" },
      { ...good, unit_price_minor: 1 },
      { ...good, shop_id: OTHER_SHOP },
      { ...good, user_id: OWNER },
      { ...good, placed_by_type: "ai" },
      { ...good, lines: [{ variant_id: VARIANT, quantity: 1, unit_price_minor: 1 }] },
      { ...good, lines: [] },
      { ...good, lines: [{ variant_id: VARIANT, quantity: 0 }] },
      { ...good, idempotency_key: "short" },
      { ...good, customer_id: "x" },
      {},
    ];
    for (const b of bad)
      expect((await as(OWNER, "post", "", b)).status, JSON.stringify(b)).toBe(422);
    expect(calls).toEqual([]);
  });
});

describe("order routes: read, submit, approve, cancel", () => {
  it("get returns the order; an odd id is a 404 and reaches no service", async () => {
    expect(orderSchema.parse((await as(OWNER, "get", `/${ORDER}`)).body)).toMatchObject({
      id: ORDER,
      shipping_address: { city: "Lahore" },
    });
    expect((await as(OWNER, "get", "/not-a-uuid")).status).toBe(404);
    expect(calls).toEqual([`get ${OWNER} ${SHOP} ${ORDER}`]);
  });
  it("submit takes the version, answers with the order, whether a price changed and where the confirmation goes", async () => {
    const r = await as(OWNER, "post", `/${ORDER}/submit`, { expected_version: 1 });
    expect(r.status).toBe(200);
    expect(submitOrderResponseSchema.parse(r.body)).toMatchObject({
      price_changed: true,
      confirmation_path: "awaiting_approval",
      order: { status: "awaiting_confirmation", version: 2 },
    });
    expect(calls[0]).toBe(`submit ${OWNER} ${SHOP} ${ORDER} {"expectedVersion":1}`);
  });
  it("approve answers with the order and how many stock lines were held", async () => {
    const r = await as(OWNER, "post", `/${ORDER}/approve`, { expected_version: 3 });
    expect(acceptanceResponseSchema.parse(r.body)).toMatchObject({
      held_lines: 1,
      order: { status: "accepted" },
    });
    expect(calls[0]).toBe(`approve ${OWNER} ${SHOP} ${ORDER} {"expectedVersion":3}`);
  });
  it("cancel sends the merchant as the verified person, with the reason", async () => {
    const r = await as(OWNER, "post", `/${ORDER}/cancel`, {
      expected_version: 4,
      reason: "customer asked",
    });
    expect(acceptanceResponseSchema.parse(r.body)).toMatchObject({
      held_lines: 0,
      order: { status: "cancelled" },
    });
    expect(calls[0]).toBe(
      `cancel {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${ORDER} {"expectedVersion":4,"reason":"customer asked"}`,
    );
  });
  it("bodies are strict: the version is needed, a reason is needed to cancel, extra keys are refused", async () => {
    for (const [p, b] of [
      ["submit", {}],
      ["submit", { expected_version: 0 }],
      ["submit", { expected_version: 1, status: "accepted" }],
      ["approve", { expected_version: 1, approved_by: OWNER }],
      ["cancel", { expected_version: 1 }],
      ["cancel", { expected_version: 1, reason: " " }],
      ["cancel", { expected_version: 1, reason: "x", shop_id: SHOP }],
    ] as const) {
      expect(
        (await as(OWNER, "post", `/${ORDER}/${p}`, b)).status,
        `${p} ${JSON.stringify(b)}`,
      ).toBe(422);
    }
    expect(calls).toEqual([]);
  });
  it("the refusals of a service reach the client as they are", async () => {
    const r = await as(OWNER, "post", `/${ORDER}/cancel`, { expected_version: 1, reason: "boom" });
    expect(r.status).toBe(409);
    expect(r.body.code ?? r.body.type).toBeDefined();
  });
  it("answers are never cached", async () => {
    expect((await as(OWNER, "get", `/${ORDER}`)).headers["cache-control"]).toMatch(/no-store/);
  });
});
