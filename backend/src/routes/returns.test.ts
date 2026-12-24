import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  listReturnsResponseSchema,
  openReturnResponseSchema,
  returnSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { ReturnView, ReturnsService } from "../modules/returns/index.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 114: the return routes with a fake service. Permissions per route, the shop and the person from the membership only, strict bodies, answers in snake case.
// Written without running (express, supertest and jose were not installable where it was written): NOT run.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // all permissions
const READER = "22222222-2222-4222-8222-222222222222"; // orders.read only
const OUTSIDER = "44444444-4444-4444-8444-444444444444"; // member of another shop
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ITEM = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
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

const view = (over: Partial<ReturnView> = {}): ReturnView => ({
  id: ID,
  orderId: ORDER,
  status: "requested",
  requestedBy: "merchant",
  reasonCode: "item_damaged",
  outcome: null,
  statusReason: null,
  decidedAt: null,
  receivedAt: null,
  closedAt: null,
  version: 1,
  createdAt: "2026-12-11T00:00:00.000Z",
  items: [{ orderItemId: ITEM, quantity: 1 }],
  ...over,
});

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(READER, shop, "staff", ["shop.read", "orders.read"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const returns: ReturnsService = {
    open: async (by, s, orderId, b) => {
      calls.push(`open ${JSON.stringify(by)} ${s} ${orderId} ${JSON.stringify(b)}`);
      return { return: view(), created: !JSON.stringify(b).includes("repeat") };
    },
    get: async (u, s, id) => {
      calls.push(`get ${u} ${s} ${id}`);
      return view();
    },
    listForOrder: async (u, s, id) => {
      calls.push(`list ${u} ${s} ${id}`);
      return [view()];
    },
    approve: async (u, s, id, b) => {
      calls.push(`approve ${u} ${s} ${id} ${JSON.stringify(b)}`);
      return view({ status: "approved", version: 2 });
    },
    reject: async (u, s, id, b) => {
      calls.push(`reject ${u} ${s} ${id} ${JSON.stringify(b)}`);
      return view({ status: "rejected", statusReason: "no", version: 2 });
    },
    receive: async (u, s, id, b) => {
      calls.push(`receive ${u} ${s} ${id} ${JSON.stringify(b)}`);
      return view({ status: "received", version: 3 });
    },
    close: async (by, s, id, b) => {
      calls.push(`close ${JSON.stringify(by)} ${s} ${id} ${JSON.stringify(b)}`);
      return view({ status: "closed", outcome: "no_remedy", version: 4 });
    },
    closeStale: async () => {
      throw new Error("the merchant routes never run the stale closing");
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    returnsService: returns,
  });
});

const base = `/v1/shops/${SHOP}/returns`;
const as = async (user: string, method: "get" | "post", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const open = {
  order_id: ORDER,
  reason_code: "item_damaged",
  idempotency_key: "ret-key-0001",
  items: [{ order_item_id: ITEM, quantity: 1 }],
};

describe("return routes: access", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["post", ""],
      ["get", `?order_id=${ORDER}`],
      ["get", `/${ID}`],
      ["post", `/${ID}/approve`],
      ["post", `/${ID}/reject`],
      ["post", `/${ID}/receive`],
      ["post", `/${ID}/close`],
    ] as const)
      expect((await request(app)[m](base + p)).status, p).toBe(401);
  });
  it("reading needs orders.read; every change needs refunds.approve", async () => {
    expect((await as(READER, "get", `/${ID}`)).status).toBe(200);
    expect((await as(READER, "get", `?order_id=${ORDER}`)).status).toBe(200);
    expect((await as(READER, "post", "", open)).status).toBe(403);
    for (const [p, b] of [
      ["approve", { expected_version: 1 }],
      ["reject", { expected_version: 1, reason: "x" }],
      ["receive", { expected_version: 2 }],
      ["close", { expected_version: 3, outcome: "no_remedy" }],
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

describe("return routes: open, read and the moves", () => {
  it("201 with the return and its lines in snake case; the shop and the person come from the membership", async () => {
    const r = await as(OWNER, "post", "", open);
    expect(r.status).toBe(201);
    expect(openReturnResponseSchema.parse(r.body)).toMatchObject({
      created: true,
      return: {
        id: ID,
        order_id: ORDER,
        status: "requested",
        items: [{ order_item_id: ITEM, quantity: 1 }],
      },
    });
    expect(calls[0]).toBe(
      `open {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${ORDER} ${JSON.stringify({ reasonCode: "item_damaged", idempotencyKey: "ret-key-0001", items: [{ orderItemId: ITEM, quantity: 1 }] })}`,
    );
  });
  it("a repeated request is a 200 with the same return", async () => {
    const r = await as(OWNER, "post", "", { ...open, idempotency_key: "ret-repeat-1" });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(false);
  });
  it("a status, an outcome, a time, a person, a shop, no lines or an unknown key is a 422 and reaches no service", async () => {
    const bad = [
      { ...open, status: "approved" },
      { ...open, outcome: "no_remedy" },
      { ...open, closed_at: "2026-01-01T00:00:00Z" },
      { ...open, requested_by: "ai" },
      { ...open, shop_id: OTHER_SHOP },
      { ...open, items: [] },
      { ...open, items: [{ order_item_id: ITEM, quantity: 0 }] },
      { ...open, items: [{ order_item_id: ITEM, quantity: 1, price: 1 }] },
      { ...open, reason_code: "because" },
      { ...open, order_id: "x" },
      {},
    ];
    for (const b of bad)
      expect((await as(OWNER, "post", "", b)).status, JSON.stringify(b)).toBe(422);
    expect(calls).toEqual([]);
  });
  it("get and list; the list needs exactly an order id", async () => {
    expect(returnSchema.parse((await as(OWNER, "get", `/${ID}`)).body)).toMatchObject({ id: ID });
    expect(
      listReturnsResponseSchema.parse((await as(OWNER, "get", `?order_id=${ORDER}`)).body).returns,
    ).toHaveLength(1);
    for (const q of ["", "?order_id=x", `?order_id=${ORDER}&status=closed`])
      expect((await as(OWNER, "get", q)).status, q).toBe(422);
    expect((await as(OWNER, "get", "/not-a-uuid")).status).toBe(404);
  });
  it("approve, reject, receive and close send the version and what the step needs", async () => {
    expect((await as(OWNER, "post", `/${ID}/approve`, { expected_version: 1 })).status).toBe(200);
    expect((await as(OWNER, "post", `/${ID}/reject`, { expected_version: 1 })).status).toBe(422);
    expect(
      (await as(OWNER, "post", `/${ID}/reject`, { expected_version: 1, reason: "no" })).status,
    ).toBe(200);
    expect((await as(OWNER, "post", `/${ID}/receive`, { expected_version: 2 })).status).toBe(200);
    expect((await as(OWNER, "post", `/${ID}/close`, { expected_version: 3 })).status).toBe(422);
    expect(
      (await as(OWNER, "post", `/${ID}/close`, { expected_version: 3, outcome: "refunded" }))
        .status,
    ).toBe(422);
    expect(
      (await as(OWNER, "post", `/${ID}/close`, { expected_version: 3, outcome: "no_remedy" }))
        .status,
    ).toBe(200);
    expect(calls).toEqual([
      `approve ${OWNER} ${SHOP} ${ID} {"expectedVersion":1}`,
      `reject ${OWNER} ${SHOP} ${ID} {"expectedVersion":1,"reason":"no"}`,
      `receive ${OWNER} ${SHOP} ${ID} {"expectedVersion":2}`,
      `close {"kind":"merchant","userId":"${OWNER}"} ${SHOP} ${ID} {"expectedVersion":3,"outcome":"no_remedy"}`,
    ]);
  });
});
