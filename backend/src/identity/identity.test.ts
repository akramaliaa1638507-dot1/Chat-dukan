import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, problemSchema, shopMembershipSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import type { TokenVerifier } from "../auth/token-verifier.js";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const USER_C = "33333333-3333-4333-8333-333333333333";
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

// In these tests the "token" is simply the user id. Real token checks are in auth/auth.test.ts.
const verifier: TokenVerifier = (token) =>
  Promise.resolve({ userId: token, email: `${token.slice(0, 4)}@example.com`, aal: "aal1" });

let store: FakeIdentityStore;
let app: ReturnType<typeof createApp>;

function as(userId: string) {
  return { Authorization: `Bearer ${userId}` };
}

beforeEach(() => {
  store = new FakeIdentityStore();
  store.addMembership(USER_A, store.makeShop(SHOP_A, "Alpha"), "owner", PERMISSIONS);
  store.addMembership(USER_B, store.makeShop(SHOP_B, "Beta"), "owner", PERMISSIONS);
  // USER_C is staff in shop A with a short permission list that does NOT include shop.read.
  store.addMembership(USER_C, store.makeShop(SHOP_A, "Alpha"), "staff", ["orders.read"]);
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: store,
  });
});

describe("GET /v1/me and /v1/me/shops", () => {
  it("returns profile fields next to the token identity", async () => {
    const res = await request(app).get("/v1/me").set(as(USER_A));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user_id: USER_A, display_name: null, locale: null });
  });

  it("lists only the caller's own shops, with role and permissions", async () => {
    const res = await request(app).get("/v1/me/shops").set(as(USER_A));
    expect(res.status).toBe(200);
    expect(res.body.shops).toHaveLength(1);
    expect(res.body.shops[0].id).toBe(SHOP_A);
    expect(res.body.shops[0].role_key).toBe("owner");
    expect(JSON.stringify(res.body)).not.toContain(SHOP_B);
  });

  it("gives a user with no shops an empty list", async () => {
    const res = await request(app)
      .get("/v1/me/shops")
      .set(as("44444444-4444-4444-8444-444444444444"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ shops: [] });
  });
});

describe("disabled accounts", () => {
  it("are refused on every route, even with a valid token", async () => {
    store.disabled.add(USER_A);
    for (const path of ["/v1/me", "/v1/me/shops", `/v1/shops/${SHOP_A}`]) {
      const res = await request(app).get(path).set(as(USER_A));
      expect(res.status, path).toBe(403);
      expect(problemSchema.parse(res.body).code).toBe("account_disabled");
    }
    const create = await request(app)
      .post("/v1/shops")
      .set(as(USER_A))
      .send({ name: "New Shop", business_country: "PK" });
    expect(create.status).toBe(403);
  });
});

describe("GET /v1/shops/:shopId (tenant resolution)", () => {
  it("returns the shop to a member and reads it through the shop-scoped path", async () => {
    const res = await request(app).get(`/v1/shops/${SHOP_A}`).set(as(USER_A));
    expect(res.status).toBe(200);
    expect(shopMembershipSchema.safeParse(res.body).success).toBe(true);
    expect(store.scopedReads).toEqual([SHOP_A]);
  });

  it("gives 404, not 403, for another tenant's shop (does not reveal it exists)", async () => {
    const res = await request(app).get(`/v1/shops/${SHOP_B}`).set(as(USER_A));
    expect(res.status).toBe(404);
    expect(problemSchema.parse(res.body).code).toBe("not_found");
    expect(store.scopedReads).toEqual([]);
  });

  it("gives the same 404 for a shop that does not exist and for a malformed id", async () => {
    const unknown = await request(app)
      .get("/v1/shops/cccccccc-cccc-4ccc-8ccc-cccccccccccc")
      .set(as(USER_A));
    const malformed = await request(app).get("/v1/shops/not-a-uuid").set(as(USER_A));
    const other = await request(app).get(`/v1/shops/${SHOP_B}`).set(as(USER_A));
    expect(unknown.status).toBe(404);
    expect(malformed.status).toBe(404);
    expect(unknown.body.code).toBe(other.body.code);
    expect(unknown.body.detail).toBe(other.body.detail);
  });

  it("ignores shop and user ids sent in headers, query or body", async () => {
    const res = await request(app)
      .get(`/v1/shops/${SHOP_B}?shop_id=${SHOP_A}&user_id=${USER_B}`)
      .set({ ...as(USER_A), "X-Shop-Id": SHOP_A, "X-User-Id": USER_B });
    expect(res.status).toBe(404);
  });

  it("gives 403 to a member who lacks shop.read", async () => {
    const res = await request(app).get(`/v1/shops/${SHOP_A}`).set(as(USER_C));
    expect(res.status).toBe(403);
    expect(problemSchema.parse(res.body).code).toBe("forbidden");
  });

  it("needs a signed-in user", async () => {
    const res = await request(app).get(`/v1/shops/${SHOP_A}`);
    expect(res.status).toBe(401);
  });
});

describe("POST /v1/shops", () => {
  it("creates a shop with defaults from the country pack and makes the caller owner", async () => {
    const res = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .send({ name: "  Ali Store  ", business_country: "PK" });
    expect(res.status).toBe(201);
    const shop = shopMembershipSchema.parse(res.body);
    expect(shop).toMatchObject({
      name: "Ali Store",
      business_country: "PK",
      default_language: "ur",
      default_currency: "PKR",
      timezone: "Asia/Karachi",
      status: "onboarding",
      role_key: "owner",
    });
    expect(shop.slug).toMatch(/^ali-store-[a-z0-9]{6}$/);
    expect(shop.permissions).toContain("billing.manage");
    const mine = await request(app).get("/v1/me/shops").set(as(USER_B));
    expect(mine.body.shops).toHaveLength(2);
  });

  it("ignores a currency or status sent by the client", async () => {
    const res = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .send({
        name: "Ali Store",
        business_country: "PK",
        default_currency: "USD",
        status: "active",
        shop_id: SHOP_A,
      });
    expect(res.status).toBe(201);
    expect(res.body.default_currency).toBe("PKR");
    expect(res.body.status).toBe("onboarding");
    expect(res.body.id).not.toBe(SHOP_A);
  });

  it("refuses a country that is not enabled on the server", async () => {
    const res = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .send({ name: "Delhi Store", business_country: "IN" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("country_not_enabled");
  });

  it("refuses an invalid body with field errors", async () => {
    const res = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .send({ name: "A", business_country: "ZZ" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("validation_error");
    expect(Array.isArray(res.body.errors)).toBe(true);
  });

  it("refuses a missing body and broken JSON without a 500", async () => {
    const none = await request(app).post("/v1/shops").set(as(USER_B));
    expect(none.status).toBe(422);
    const broken = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .set("Content-Type", "application/json")
      .send("{oops");
    expect(broken.status).toBe(400);
    expect(broken.body.code).toBe("invalid_json");
  });

  it("checks language and time zone against the country", async () => {
    const lang = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .send({ name: "Ali Store", business_country: "PK", default_language: "fr" });
    expect(lang.body.code).toBe("invalid_language");
    const tz = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .send({ name: "Ali Store", business_country: "PK", timezone: "Europe/Paris" });
    expect(tz.body.code).toBe("invalid_timezone");
  });

  it("stops at five shops per owner", async () => {
    for (let i = 0; i < 4; i += 1) {
      const ok = await request(app)
        .post("/v1/shops")
        .set(as(USER_B))
        .send({ name: `Store ${i}`, business_country: "PK" });
      expect(ok.status).toBe(201);
    }
    const sixth = await request(app)
      .post("/v1/shops")
      .set(as(USER_B))
      .send({ name: "Store six", business_country: "PK" });
    expect(sixth.status).toBe(409);
    expect(sixth.body.code).toBe("shop_limit_reached");
  });

  it("needs a signed-in user", async () => {
    const res = await request(app)
      .post("/v1/shops")
      .send({ name: "Ali Store", business_country: "PK" });
    expect(res.status).toBe(401);
  });
});

describe("database not configured", () => {
  it("answers 503 for identity routes", async () => {
    const bare = createApp(
      loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }),
      createLogger("silent"),
      {
        tokenVerifier: verifier,
      },
    );
    const res = await request(bare).get("/v1/me").set(as(USER_A));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("database_unavailable");
  });
});
