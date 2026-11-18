import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  adjustStockResultSchema,
  inventoryPageSchema,
  movementPageSchema,
  problemSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createInventoryService } from "../modules/inventory/service.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakeInventoryRepo } from "../test-support/fake-inventory.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222"; // shop.read only
const READER = "44444444-4444-4444-8444-444444444444"; // inventory.read only
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V1 = "00000000-0000-4000-8000-000000000001";
const KEY = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let env: FakePrivacyEnv;
let repo: FakeInventoryRepo;
let app: ReturnType<typeof createApp>;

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

beforeEach(() => {
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(STAFF, shop, "staff", ["shop.read"]);
  ids.addMembership(READER, shop, "staff", ["shop.read", "inventory.read"]);
  env = new FakePrivacyEnv();
  repo = new FakeInventoryRepo(env);
  repo.seedVariant(SHOP, V1, { product_name: "Shirt", variant_name: "M" });
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    inventoryService: createInventoryService({ tx: env.tx, repo }),
  });
});

const base = `/v1/shops/${SHOP}/inventory`;
const as = async (user: string, method: "get" | "post", path: string, body?: unknown) => {
  const r = request(app)
    [method](path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const setStock = (quantity: number, key = 1, extra: object = {}) =>
  as(OWNER, "post", `${base}/adjustments`, {
    variant_id: V1,
    idempotency_key: KEY(key),
    reason: "adjustment",
    change: { mode: "set", quantity },
    ...extra,
  });

describe("access", () => {
  it("needs a sign-in; inventory.read to read, inventory.adjust to change; a stranger gets 404", async () => {
    expect((await request(app).get(base)).status).toBe(401);
    expect((await as(STAFF, "get", base)).status).toBe(403);
    expect((await as(READER, "get", base)).status).toBe(200);
    expect(
      (
        await as(READER, "post", `${base}/adjustments`, {
          variant_id: V1,
          idempotency_key: KEY(1),
          reason: "adjustment",
          change: { mode: "set", quantity: 1 },
        })
      ).status,
    ).toBe(403);
    expect((await as(STRANGER, "get", base)).status).toBe(404);
    expect((await as(STRANGER, "post", `${base}/adjustments`, {})).status).toBe(404);
    expect((await as(STAFF, "get", `${base}/${V1}/movements`)).status).toBe(403);
    expect(env.audits).toHaveLength(0);
  });
});

describe("adjustments", () => {
  it("sets stock (200), lists it, shows the ledger, audits, and is never cached", async () => {
    const res = await setStock(12, 1, { note: "first count" });
    expect(res.status).toBe(200);
    expect(adjustStockResultSchema.parse(res.body).item.on_hand).toBe(12);
    const page = inventoryPageSchema.parse((await as(READER, "get", base)).body);
    expect(page.items[0]).toMatchObject({
      product_name: "Shirt",
      on_hand: 12,
      available: 12,
      counted: true,
    });
    const ledger = movementPageSchema.parse(
      (await as(READER, "get", `${base}/${V1}/movements`)).body,
    );
    expect(ledger.movements[0]).toMatchObject({
      reason: "adjustment",
      delta_on_hand: 12,
      note: "first count",
    });
    expect(env.audits.map((a) => a.action)).toEqual(["inventory.adjust"]);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("answers a repeated request key with replayed true and changes nothing", async () => {
    await setStock(5, 9);
    const again = adjustStockResultSchema.parse((await setStock(5, 9)).body);
    expect(again.replayed).toBe(true);
    expect(repo.store.movements).toHaveLength(1);
  });

  it("refuses unknown fields, a shop id, a bad key, a zero change and too many decimals (422)", async () => {
    const good = {
      variant_id: V1,
      idempotency_key: KEY(1),
      reason: "adjustment",
      change: { mode: "set", quantity: 1 },
    };
    const bad = [
      { ...good, shop_id: SHOP },
      { ...good, idempotency_key: "not-a-uuid" },
      { ...good, reason: "sale" },
      { ...good, change: { mode: "change", delta: 0 } },
      { ...good, change: { mode: "set", quantity: -1 } },
      { ...good, change: { mode: "set", quantity: 1.00001 } },
      { ...good, change: { mode: "set", quantity: 1, extra: true } },
      { ...good, note: "" },
    ];
    for (const body of bad) {
      const res = await as(OWNER, "post", `${base}/adjustments`, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(problemSchema.parse(res.body).code).toBe("validation_error");
    }
    expect((await as(OWNER, "get", `${base}?limit=1000`)).status).toBe(422);
    expect((await as(OWNER, "get", `${base}?out_of_stock=maybe`)).status).toBe(422);
    expect(repo.store.movements).toHaveLength(0);
  });

  it("answers 409 for stock below zero, 404 for an unknown or malformed variant", async () => {
    await setStock(2, 1);
    const res = await as(OWNER, "post", `${base}/adjustments`, {
      variant_id: V1,
      idempotency_key: KEY(2),
      reason: "adjustment",
      change: { mode: "change", delta: -5 },
    });
    expect(res.status).toBe(409);
    expect(problemSchema.parse(res.body).code).toBe("negative_stock");
    const unknown = await as(OWNER, "post", `${base}/adjustments`, {
      variant_id: "99999999-9999-4999-8999-999999999999",
      idempotency_key: KEY(3),
      reason: "adjustment",
      change: { mode: "set", quantity: 1 },
    });
    expect(unknown.status).toBe(404);
    expect((await as(OWNER, "get", `${base}/not-a-uuid/movements`)).status).toBe(404);
  });
});

describe("what has no route", () => {
  it("reservations cannot be made or released over HTTP (only the order service and the expiry job do that)", async () => {
    for (const path of ["reservations", "reserve", "release", "commit"]) {
      expect((await as(OWNER, "post", `${base}/${path}`, {})).status, path).toBe(404);
    }
  });
});
