import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  deliverySchema,
  listDeliveriesResponseSchema,
  openDeliveryResponseSchema,
  recordCashResponseSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { DeliveriesService, DeliveryView } from "../modules/deliveries/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 118: the delivery routes with a fake service. Permissions per route, the shop and the person from the membership only, strict bodies, answers in snake case.
// Written without running (express, supertest and jose were not installable where it was written): NOT run.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // all permissions
const RIDER = "22222222-2222-4222-8222-222222222222"; // delivery.read and delivery.update
const STAFF = "33333333-3333-4333-8333-333333333333"; // orders.read only
const OUTSIDER = "44444444-4444-4444-8444-444444444444"; // member of another shop
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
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

const view = (over: Partial<DeliveryView> = {}): DeliveryView => ({
  id: ID,
  orderId: ORDER,
  method: "own_rider",
  courierKey: null,
  assigneeUserId: null,
  status: "requested",
  currency: "PKR",
  codAmountMinor: 5000,
  codCollectedMinor: null,
  codCollectedAt: null,
  codSettledAt: null,
  failureReasonCode: null,
  statusReason: null,
  attempts: 0,
  trackingNumber: null,
  version: 1,
  createdAt: "2026-12-12T00:00:00.000Z",
  updatedAt: "2026-12-12T00:00:00.000Z",
  ...over,
});

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(RIDER, shop, "rider", ["shop.read", "delivery.read", "delivery.update"]);
  ids.addMembership(STAFF, shop, "staff", ["shop.read", "orders.read"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const j = (b: unknown) => JSON.stringify(b);
  const step =
    (name: string, over: Partial<DeliveryView>) =>
    async (u: string, s: string, id: string, b: unknown) => {
      calls.push(`${name} ${u} ${s} ${id} ${j(b)}`);
      return view({ version: 2, ...over });
    };
  const svc: DeliveriesService = {
    open: async (by, s, o, b) => {
      calls.push(`open ${j(by)} ${s} ${o} ${j(b)}`);
      return { delivery: view(), created: !j(b).includes("repeat") };
    },
    assign: step("assign", { status: "assigned", assigneeUserId: RIDER }),
    pickUp: step("pickUp", { status: "picked_up" }),
    startTransit: step("startTransit", { status: "in_transit" }),
    recordCash: async (u, s, id, b) => {
      calls.push(`recordCash ${u} ${s} ${id} ${j(b)}`);
      return {
        delivery: view({ version: 2, codCollectedMinor: 4000 }),
        cash: {
          dueMinor: 5000,
          collectedMinor: 4000,
          matches: false,
          shortMinor: 1000,
          overMinor: 0,
        },
      };
    },
    deliver: step("deliver", { status: "delivered" }),
    fail: async (u, s, id, b) => {
      calls.push(`fail ${u} ${s} ${id} ${j(b)}`);
      return view({
        status: "failed",
        failureReasonCode: "customer_not_home",
        attempts: 1,
        version: 2,
      });
    },
    returnBack: step("returnBack", { status: "returned" }),
    cancel: async (u, s, id, b) => {
      calls.push(`cancel ${u} ${s} ${id} ${j(b)}`);
      if (j(b).includes("boom")) throw new HttpError(409, "invalid_transition", "no");
      return view({ status: "cancelled", statusReason: "x", version: 2 });
    },
    settle: step("settle", { codSettledAt: "2026-12-12T01:00:00.000Z" }),
    courierReport: async () => {
      throw new Error("the routes never run a courier's report");
    },
    get: async (u, s, id) => {
      calls.push(`get ${u} ${s} ${id}`);
      return view();
    },
    listForOrder: async (u, s, id) => {
      calls.push(`listO ${u} ${s} ${id}`);
      return [view()];
    },
    list: async (u, s, q) => {
      calls.push(`list ${u} ${s} ${j(q)}`);
      return [view()];
    },
    history: async (u, s, id) => {
      calls.push(`history ${u} ${s} ${id}`);
      return [
        {
          fromStatus: null,
          toStatus: "requested",
          actorType: "user",
          reasonCode: null,
          reason: null,
          createdAt: "2026-12-12T00:00:00.000Z",
        },
      ];
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    deliveriesService: svc,
  });
});

const base = `/v1/shops/${SHOP}/deliveries`;
const as = async (user: string, method: "get" | "post", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const open = { order_id: ORDER, method: "own_rider", idempotency_key: "del-key-0001" };
const moves: [string, unknown][] = [
  ["pick-up", { expected_version: 1 }],
  ["start-transit", { expected_version: 1 }],
  ["record-cash", { expected_version: 1, collected_minor: 4000 }],
  ["deliver", { expected_version: 1 }],
  ["fail", { expected_version: 1, reason_code: "customer_not_home" }],
];
const merchantOnly: [string, unknown][] = [
  ["assign", { expected_version: 1, assignee_user_id: RIDER }],
  ["return", { expected_version: 1 }],
  ["cancel", { expected_version: 1, reason: "x" }],
  ["settle", { expected_version: 1 }],
];

describe("delivery routes: access", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", ""],
      ["get", `/${ID}`],
      ["get", `/${ID}/history`],
      ...[...moves, ...merchantOnly].map(([x]) => ["post", `/${ID}/${x}`] as const),
    ] as const)
      expect((await request(app)[m](base + p)).status, p).toBe(401);
  });
  it("a rider reads and takes the rider's steps, but opens, assigns, returns, cancels, settles and reads the history only as a merchant", async () => {
    expect((await as(RIDER, "get", "")).status).toBe(200);
    expect((await as(RIDER, "get", `/${ID}`)).status).toBe(200);
    for (const [p, b] of moves)
      expect((await as(RIDER, "post", `/${ID}/${p}`, b)).status, p).toBe(200);
    expect((await as(RIDER, "post", "", open)).status).toBe(403);
    expect((await as(RIDER, "get", `/${ID}/history`)).status).toBe(403);
    for (const [p, b] of merchantOnly)
      expect((await as(RIDER, "post", `/${ID}/${p}`, b)).status, p).toBe(403);
  });
  it("a member without delivery permissions gets nothing; a member of another shop gets nothing of this shop", async () => {
    for (const [m, p, b] of [
      ["get", "", undefined],
      ["get", `/${ID}`, undefined],
      ["post", `/${ID}/deliver`, { expected_version: 1 }],
      ["post", "", open],
    ] as const) {
      expect((await as(STAFF, m, p, b)).status, p).toBe(403);
      expect([403, 404]).toContain((await as(OUTSIDER, m, p, b)).status);
    }
    expect(calls).toEqual([]);
  });
});

describe("delivery routes: moves and reads", () => {
  it("open: 201 in snake case; the shop and the person come from the membership; a repeated key is a 200", async () => {
    const r = await as(OWNER, "post", "", open);
    expect(r.status).toBe(201);
    expect(openDeliveryResponseSchema.parse(r.body)).toMatchObject({
      created: true,
      delivery: {
        id: ID,
        order_id: ORDER,
        status: "requested",
        cod_amount_minor: 5000,
        method: "own_rider",
      },
    });
    expect(calls[0]).toBe(
      `open {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${ORDER} ${JSON.stringify({ method: "own_rider", idempotencyKey: "del-key-0001" })}`,
    );
    expect((await as(OWNER, "post", "", { ...open, idempotency_key: "del-repeat-1" })).status).toBe(
      200,
    );
  });
  it("a status, a currency, a cash due, an assignee, a person, a shop or any unknown key is a 422 and reaches no service", async () => {
    const bad = [
      { ...open, status: "delivered" },
      { ...open, currency: "USD" },
      { ...open, cod_amount_minor: 1 },
      { ...open, assignee_user_id: RIDER },
      { ...open, requested_by: "ai" },
      { ...open, shop_id: OTHER_SHOP },
      { ...open, method: "drone" },
      { ...open, order_id: "x" },
      { ...open, idempotency_key: "short" },
      { ...open, courier_key: "Bad Key" },
      {},
    ];
    for (const b of bad)
      expect((await as(OWNER, "post", "", b)).status, JSON.stringify(b)).toBe(422);
    for (const [p, b] of [
      ["assign", { expected_version: 1, assignee_user_id: "x" }],
      ["pick-up", { expected_version: 0 }],
      ["pick-up", { expected_version: 1, status: "x" }],
      ["record-cash", { expected_version: 1, collected_minor: -1 }],
      ["record-cash", { expected_version: 1, collected_minor: 1.5 }],
      ["fail", { expected_version: 1, reason_code: "because" }],
      ["fail", { expected_version: 1 }],
      ["cancel", { expected_version: 1, reason: " " }],
    ] as const) {
      expect((await as(OWNER, "post", `/${ID}/${p}`, b)).status, p).toBe(422);
    }
    expect(calls).toEqual([]);
  });
  it("each move sends the version and the verified person to the service, and answers with the delivery", async () => {
    for (const [p, b] of [...moves, ...merchantOnly]) {
      const r = await as(OWNER, "post", `/${ID}/${p}`, b);
      expect(r.status, p).toBe(200);
      if (p === "record-cash")
        expect(recordCashResponseSchema.parse(r.body).cash).toEqual({
          due_minor: 5000,
          collected_minor: 4000,
          matches: false,
          short_minor: 1000,
          over_minor: 0,
        });
      else expect(deliverySchema.parse(r.body).id).toBe(ID);
    }
    expect(calls).toContain(
      `assign ${OWNER} ${SHOP} ${ID} ${JSON.stringify({ expectedVersion: 1, assigneeUserId: RIDER })}`,
    );
    expect(calls).toContain(
      `fail ${OWNER} ${SHOP} ${ID} ${JSON.stringify({ expectedVersion: 1, reasonCode: "customer_not_home" })}`,
    );
  });
  it("an odd id is a 404 and a service refusal keeps its status and code", async () => {
    expect((await as(OWNER, "get", "/nope")).status).toBe(404);
    expect((await as(OWNER, "post", "/nope/deliver", { expected_version: 1 })).status).toBe(404);
    const r = await as(OWNER, "post", `/${ID}/cancel`, { expected_version: 1, reason: "boom" });
    expect(r.status).toBe(409);
    expect(r.body.code ?? r.body.type).toBeDefined();
  });
  it("lists by order or by status; both together, or an odd limit, is a 422; history is a merchant read", async () => {
    expect(
      listDeliveriesResponseSchema.parse((await as(OWNER, "get", `?order_id=${ORDER}`)).body)
        .deliveries,
    ).toHaveLength(1);
    expect((await as(OWNER, "get", "?status=in_transit&limit=5")).status).toBe(200);
    expect(calls).toContain(
      `list ${OWNER} ${SHOP} ${JSON.stringify({ status: "in_transit", limit: 5 })}`,
    );
    for (const q of [
      `?order_id=${ORDER}&status=requested`,
      "?limit=1000",
      "?status=flying",
      "?shop_id=x",
    ])
      expect((await as(OWNER, "get", q)).status, q).toBe(422);
    const h = await as(OWNER, "get", `/${ID}/history`);
    expect(h.status).toBe(200);
    expect(h.body.events[0]).toMatchObject({
      from_status: null,
      to_status: "requested",
      actor_type: "user",
    });
  });
});
