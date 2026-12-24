import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeEach, beforeAll, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  deleteResponseSchema,
  exportResponseSchema,
  privacySettingsResponseSchema,
  problemSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import {
  PrivacyHandlerRegistry,
  consentHandler,
  createPrivacyService,
  webhookEventsHandler,
} from "../modules/privacy/index.js";
import { DEFAULT_POLICIES } from "../ratelimit/policy.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CUSTOMER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const GOOD = { retention_chat_days: 180, retention_media_days: 30, ai_memory_days: 90 };

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let ids: FakeIdentityStore;
let env: FakePrivacyEnv;
let app: ReturnType<typeof createApp>;

// The route tests use the consent and provider-event handlers only: the other handlers run SQL that this fake database does not know (their own tests cover them).
const routeHandlers = new PrivacyHandlerRegistry();
routeHandlers.register(consentHandler);
routeHandlers.register(webhookEventsHandler);

function build(requestLimit = 100) {
  return createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    privacyService: createPrivacyService({
      tx: env.tx,
      repo: env.repo,
      handlers: routeHandlers,
      customers: env.directory,
    }),
    rateLimitPolicies: {
      ...DEFAULT_POLICIES,
      privacyRequest: { name: "privacy_request", limit: requestLimit, windowMs: 60_000 },
    },
  });
}

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  verifier = createJwksVerifier({ getKey: createLocalJWKSet({ keys: [jwk] }), issuer: ISSUER });
  ids = new FakeIdentityStore();
  ids.addMembership(OWNER, ids.makeShop(SHOP, "Alpha"), "owner", PERMISSIONS);
  ids.addMembership(STAFF, ids.makeShop(SHOP, "Alpha"), "staff", ["shop.read", "orders.read"]);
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
  env = new FakePrivacyEnv();
  env.addCustomer(SHOP, CUSTOMER);
  app = build();
});

const base = `/v1/shops/${SHOP}/privacy`;
const as = async (user: string, method: "get" | "post" | "put", path: string, body?: unknown) => {
  const r = request(app)
    [method](`${base}${path}`)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("access", () => {
  it("every route needs a sign-in and privacy.manage (staff gets 403), a stranger gets 404", async () => {
    const calls: ["get" | "post" | "put", string, unknown?][] = [
      ["get", "/settings"],
      ["put", "/settings", GOOD],
      ["get", "/consents"],
      [
        "post",
        "/consents",
        { customer_id: CUSTOMER, purpose: "terms", granted: true, text_version: "v1" },
      ],
      ["get", "/requests"],
      ["get", "/requests/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"],
      ["post", "/export", { customer_id: CUSTOMER }],
      ["post", "/delete-customer", { customer_id: CUSTOMER, confirm: true }],
    ];
    for (const [m, p, b] of calls) {
      expect((await request(app)[m](`${base}${p}`)).status, `${m} ${p} without token`).toBe(401);
      expect((await as(STAFF, m, p, b)).status, `${m} ${p} staff`).toBe(403);
      expect(
        (await as("33333333-3333-4333-8333-333333333333", m, p, b)).status,
        `${m} ${p} stranger`,
      ).toBe(404);
    }
    expect(env.requests).toHaveLength(0);
    expect(env.settings.size).toBe(0);
  });
});

describe("settings", () => {
  it("answers defaults, saves, and answers what was saved", async () => {
    const first = privacySettingsResponseSchema.parse((await as(OWNER, "get", "/settings")).body);
    expect(first).toEqual({
      retention_chat_days: 365,
      retention_media_days: 90,
      ai_memory_days: 365,
      customized: false,
    });
    const put = await as(OWNER, "put", "/settings", GOOD);
    expect(put.status).toBe(200);
    expect(privacySettingsResponseSchema.parse((await as(OWNER, "get", "/settings")).body)).toEqual(
      { ...GOOD, customized: true },
    );
    expect(env.audits.map((a) => a.action)).toEqual(["privacy.settings.update"]);
  });

  it("refuses values outside the lists, missing values, and any shop id from the client (422)", async () => {
    for (const body of [
      { ...GOOD, retention_chat_days: 30 },
      { ...GOOD, retention_media_days: 45 },
      { retention_chat_days: 90 },
      { ...GOOD, shop_id: OTHER },
      [],
    ]) {
      const res = await as(OWNER, "put", "/settings", body);
      expect(res.status).toBe(422);
      expect(problemSchema.parse(res.body).code).toBe("validation_error");
    }
    expect(env.settings.size).toBe(0);
  });

  it("only ever writes the shop of the verified membership", async () => {
    await as(OWNER, "put", "/settings", GOOD);
    expect([...env.settings.keys()]).toEqual([SHOP]);
  });
});

describe("consent", () => {
  const body = {
    customer_id: CUSTOMER,
    purpose: "marketing",
    granted: true,
    channel: "whatsapp",
    text_version: "privacy-2026-11",
  };
  it("records and lists, and refuses an unknown customer", async () => {
    expect((await as(OWNER, "post", "/consents", { ...body, customer_id: OTHER })).status).toBe(
      404,
    );
    expect((await as(OWNER, "post", "/consents", body)).status).toBe(201);
    const list = await as(OWNER, "get", `/consents?customer_id=${CUSTOMER}`);
    expect(list.status).toBe(200);
    expect(list.body.entries).toHaveLength(1);
    expect((await as(OWNER, "get", "/consents?customer_id=nope")).status).toBe(422);
    expect((await as(OWNER, "get", "/consents?limit=0")).status).toBe(422);
    expect((await as(OWNER, "get", "/consents?before=abc")).status).toBe(422);
  });
});

describe("export and deletion", () => {
  it("export: 404 for an unknown customer, 201 with the data and a record for a known one", async () => {
    expect((await as(OWNER, "post", "/export", { customer_id: OTHER })).status).toBe(404);
    const res = await as(OWNER, "post", "/export", { customer_id: CUSTOMER });
    expect(res.status).toBe(201);
    const parsed = exportResponseSchema.parse(res.body);
    expect(parsed.request.status).toBe("completed");
    expect(Object.keys(parsed.export.parts)).toEqual(["consent", "webhook_events"]);
    expect(res.headers["content-disposition"]).toContain("attachment");
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("export does not keep the exported data in the request record", async () => {
    await as(OWNER, "post", "/consents", {
      customer_id: CUSTOMER,
      purpose: "terms",
      granted: true,
      text_version: "v1",
    });
    await as(OWNER, "post", "/export", { customer_id: CUSTOMER });
    expect(JSON.stringify(env.requests)).not.toContain("terms");
  });

  it("deletion needs confirm: true and a known customer", async () => {
    expect((await as(OWNER, "post", "/delete-customer", { customer_id: CUSTOMER })).status).toBe(
      422,
    );
    expect(
      (await as(OWNER, "post", "/delete-customer", { customer_id: CUSTOMER, confirm: false }))
        .status,
    ).toBe(422);
    expect(
      (await as(OWNER, "post", "/delete-customer", { customer_id: OTHER, confirm: true })).status,
    ).toBe(404);
    const ok = await as(OWNER, "post", "/delete-customer", {
      customer_id: CUSTOMER,
      confirm: true,
    });
    expect(ok.status).toBe(201);
    expect(deleteResponseSchema.parse(ok.body).request.type).toBe("delete_customer");
  });

  it("body fields are strict: no shop id, no extras", async () => {
    expect(
      (await as(OWNER, "post", "/export", { customer_id: CUSTOMER, shop_id: OTHER })).status,
    ).toBe(422);
    expect(
      (
        await as(OWNER, "post", "/delete-customer", {
          customer_id: CUSTOMER,
          confirm: true,
          shop_id: OTHER,
        })
      ).status,
    ).toBe(422);
  });

  it("has its own tighter limit (429 with Retry-After)", async () => {
    app = build(2);
    for (let i = 0; i < 2; i += 1)
      expect((await as(OWNER, "post", "/export", { customer_id: CUSTOMER })).status).toBe(201);
    const res = await as(OWNER, "post", "/export", { customer_id: CUSTOMER });
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });
});

describe("request history", () => {
  it("lists the newest requests and finds one by id; a malformed or unknown id is 404", async () => {
    await as(OWNER, "post", "/export", { customer_id: CUSTOMER });
    const list = await as(OWNER, "get", "/requests?limit=5");
    expect(list.status).toBe(200);
    expect(list.body.requests).toHaveLength(1);
    const id = list.body.requests[0].id as string;
    expect((await as(OWNER, "get", `/requests/${id}`)).status).toBe(200);
    expect((await as(OWNER, "get", "/requests/not-a-uuid")).status).toBe(404);
    expect((await as(OWNER, "get", "/requests/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")).status).toBe(
      404,
    );
    expect((await as(OWNER, "get", "/requests?limit=101")).status).toBe(422);
    expect((await as(OWNER, "get", "/requests?before=garbage")).status).toBe(422);
  });
});
