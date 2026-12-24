import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  problemSchema,
  setWebChatRequestSchema,
  webChatStateSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createInboundService } from "../modules/conversations/inbound.js";
import {
  createPublicWebChatService,
  createWebChatPageService,
} from "../modules/web-chat/service.js";
import { DEFAULT_POLICIES } from "../ratelimit/policy.js";
import type { Policies } from "../ratelimit/policy.js";
import { FakeChat } from "../test-support/fake-chat.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import { FakeWebChat } from "../test-support/fake-web-chat.js";

// HTTP matrix of the `public_chat` scope (the website chat widget) and the merchant switch. Fakes stand in for the database.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222"; // shop.read only
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SETUP_SHOP = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MSG = "10000000-0000-4000-8000-0000000000a1";
const SECRET = "s".repeat(40);

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let env: FakePrivacyEnv;
let chat: FakeChat;
let web: FakeWebChat;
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

function build(policies?: Policies) {
  const ids = new FakeIdentityStore();
  const a = { ...ids.makeShop(SHOP_A, "Alpha"), status: "active" as const };
  const setup = ids.makeShop(SETUP_SHOP, "Charlie");
  ids.addMembership(OWNER, a, "owner", PERMISSIONS);
  ids.addMembership(OWNER, setup, "owner", PERMISSIONS);
  ids.addMembership(STAFF, a, "staff", ["shop.read"]);
  env = new FakePrivacyEnv();
  chat = new FakeChat(env);
  web = new FakeWebChat(env);
  web.seedShop(SHOP_A, "alpha-store", { name: "Alpha", language: "ur", enabled: true });
  web.seedShop(SHOP_B, "bravo-store", { name: "Bravo", language: "en", enabled: true });
  web.seedShop(SETUP_SHOP, "charlie-store", {
    name: "Charlie",
    status: "onboarding",
    enabled: false,
  });
  const limiter = { check: () => Promise.resolve({ allowed: true }) };
  const inbound = createInboundService({
    tx: env.tx,
    conversations: chat.conversationsRepo,
    customers: chat.customersRepo,
    limiter,
    policies: {
      soft: DEFAULT_POLICIES.customerInbound,
      hard: DEFAULT_POLICIES.customerInboundHard,
    },
  });
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    publicWebChatService: createPublicWebChatService({
      tx: env.tx,
      repo: web,
      conversations: chat.conversationsRepo,
      inbound,
      limiter,
      shopPolicy: DEFAULT_POLICIES.webChatShop,
      secret: SECRET,
    }),
    webChatPageService: createWebChatPageService({ tx: env.tx, repo: web }),
    ...(policies ? { rateLimitPolicies: policies } : {}),
  });
}

beforeEach(() => build());

const session = async (slug = "alpha-store") =>
  (await request(app).post(`/v1/public/chat/${slug}/session`).send({})).body.token as string;
const send = (slug: string, token: string | null, body: object) => {
  const r = request(app).post(`/v1/public/chat/${slug}/messages`);
  return (token ? r.set("Authorization", `Bearer ${token}`) : r).send(body);
};

describe("public chat: open, session, send, read", () => {
  it("works without any sign-in", async () => {
    expect((await request(app).get("/v1/public/chat/alpha-store/config")).body).toEqual({
      shop: { name: "Alpha", language: "ur" },
    });
    const token = await session();
    const sent = await send("alpha-store", token, {
      text: "Salam",
      client_message_id: MSG,
      name: "Ayesha",
    });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ duplicate: false });
    const read = await request(app)
      .get("/v1/public/chat/alpha-store/messages")
      .set("Authorization", `Bearer ${token}`);
    expect(read.status).toBe(200);
    expect(read.body.messages.map((m: { from: string; text: string }) => [m.from, m.text])).toEqual(
      [["visitor", "Salam"]],
    );
  });

  it("never carries a shop id, a customer id or another shop's name", async () => {
    const token = await session();
    await send("alpha-store", token, { text: "Hi", client_message_id: MSG });
    const texts = [
      JSON.stringify((await request(app).get("/v1/public/chat/alpha-store/config")).body),
      JSON.stringify(
        (
          await request(app)
            .get("/v1/public/chat/alpha-store/messages")
            .set("Authorization", `Bearer ${token}`)
        ).body,
      ),
      JSON.stringify(
        (
          await send("alpha-store", token, {
            text: "again",
            client_message_id: "10000000-0000-4000-8000-0000000000a2",
          })
        ).body,
      ),
    ].join("");
    for (const needle of [
      SHOP_A,
      SHOP_B,
      "Bravo",
      chat.store.customers[0]?.id ?? "x",
      chat.store.conversations[0]?.id ?? "y",
    ])
      expect(texts, needle).not.toContain(needle);
  });

  it("an unknown slug, a malformed slug, a widget that is off and a shop in setup are the same 404 on every route", async () => {
    const token = await session();
    const probes = [
      (s: string) => request(app).get(`/v1/public/chat/${s}/config`),
      (s: string) => request(app).post(`/v1/public/chat/${s}/session`).send({}),
      (s: string) => send(s, token, { text: "Hi", client_message_id: MSG }),
      (s: string) =>
        request(app).get(`/v1/public/chat/${s}/messages`).set("Authorization", `Bearer ${token}`),
    ];
    for (const probe of probes) {
      const unknown = await probe("no-such-store");
      const malformed = await probe("Not%20A%20Slug");
      const setup = await probe("charlie-store");
      for (const res of [unknown, malformed, setup]) {
        expect(res.status).toBe(404);
        expect(problemSchema.parse(res.body).code).toBe("not_found");
      }
      expect({ ...malformed.body, request_id: "" }).toEqual({ ...unknown.body, request_id: "" });
      expect({ ...setup.body, request_id: "" }).toEqual({ ...unknown.body, request_id: "" });
    }
  });

  it("turning the widget off, or suspending the shop, stops it at once", async () => {
    const token = await session();
    web.shop(SHOP_A).enabled = false;
    expect((await request(app).get("/v1/public/chat/alpha-store/config")).status).toBe(404);
    expect((await send("alpha-store", token, { text: "Hi", client_message_id: MSG })).status).toBe(
      404,
    );
    web.shop(SHOP_A).enabled = true;
    web.shop(SHOP_A).status = "suspended";
    expect((await request(app).get("/v1/public/chat/alpha-store/config")).status).toBe(404);
  });

  it("a missing token, a forged token, another shop's token and a Supabase sign-in token are all 401", async () => {
    const own = await session();
    const bravo = await session("bravo-store");
    expect((await send("alpha-store", null, { text: "Hi", client_message_id: MSG })).status).toBe(
      401,
    );
    expect(
      (await send("alpha-store", `${own}x`, { text: "Hi", client_message_id: MSG })).status,
    ).toBe(401);
    expect((await send("alpha-store", bravo, { text: "Hi", client_message_id: MSG })).status).toBe(
      401,
    );
    expect(
      (await send("alpha-store", await sign(OWNER), { text: "Hi", client_message_id: MSG })).status,
    ).toBe(401);
    expect((await request(app).get("/v1/public/chat/alpha-store/messages")).status).toBe(401);
    expect(chat.store.messages).toHaveLength(0);
  });

  it("a header, a token of a member or a query cannot pick another shop", async () => {
    const token = await session();
    const res = await request(app)
      .post("/v1/public/chat/alpha-store/messages?shop_id=" + SHOP_B)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Shop-Id", SHOP_B)
      .send({ text: "for alpha only", client_message_id: MSG });
    expect(res.status).toBe(200);
    expect(chat.store.messages.map((m) => m.shop_id)).toEqual([SHOP_A]);
  });

  it("checks the body before the shop: the same 422 for a known and an unknown slug, and refuses extra fields", async () => {
    const token = await session();
    const bad = [
      {},
      { text: "", client_message_id: MSG },
      { text: "x", client_message_id: "nope" },
      { text: "x".repeat(2001), client_message_id: MSG },
      { text: "x", client_message_id: MSG, shop_id: SHOP_B },
      { text: "x", client_message_id: MSG, name: "n".repeat(41) },
    ];
    for (const body of bad) {
      const known = await send("alpha-store", token, body);
      const unknown = await send("no-such-store", token, body);
      expect([known.status, unknown.status], JSON.stringify(body).slice(0, 40)).toEqual([422, 422]);
    }
  });

  it("repeating a message id stores one message and says so", async () => {
    const token = await session();
    await send("alpha-store", token, { text: "Hi", client_message_id: MSG });
    const again = await send("alpha-store", token, { text: "Hi", client_message_id: MSG });
    expect(again.body.duplicate).toBe(true);
    expect(chat.store.messages).toHaveLength(1);
  });

  it("customer text is stored as given and is only ever returned as JSON text", async () => {
    const token = await session();
    await send("alpha-store", token, {
      text: '<script>alert(1)</script> & "quotes"',
      client_message_id: MSG,
      name: "<b>Eve</b>",
    });
    const res = await request(app)
      .get("/v1/public/chat/alpha-store/messages")
      .set("Authorization", `Bearer ${token}`);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.body.messages[0].text).toBe('<script>alert(1)</script> & "quotes"');
  });

  it("sending is limited per network: the third message in a minute is 429 when the limit is two", async () => {
    build({
      ...DEFAULT_POLICIES,
      publicWebChatSend: { ...DEFAULT_POLICIES.publicWebChatSend, limit: 2 },
    });
    const token = await session();
    const ids = ["a1", "a2", "a3"].map((s) => `10000000-0000-4000-8000-0000000000${s}`);
    const statuses: number[] = [];
    for (const id of ids)
      statuses.push(
        (await send("alpha-store", token, { text: "Hi", client_message_id: id })).status,
      );
    expect(statuses).toEqual([200, 200, 429]);
  });
});

describe("the merchant switch (GET and PUT /v1/shops/:shopId/web-chat)", () => {
  const base = (shop = SHOP_A) => `/v1/shops/${shop}/web-chat`;
  const as = async (user: string, method: "get" | "put", path: string, body?: unknown) => {
    const r = request(app)
      [method](path)
      .set("Authorization", `Bearer ${await sign(user)}`);
    return body === undefined ? r : r.send(body as object);
  };

  it("needs a sign-in and integrations.manage; a stranger gets 404", async () => {
    expect((await request(app).get(base())).status).toBe(401);
    expect((await request(app).put(base()).send({ enabled: true })).status).toBe(401);
    expect((await as(STAFF, "get", base())).status).toBe(403);
    expect((await as(STAFF, "put", base(), { enabled: false })).status).toBe(403);
    expect((await as(STRANGER, "get", base())).status).toBe(404);
    expect((await as(OWNER, "get", base())).status).toBe(200);
  });

  it("shows the state, turns it on and off, audits real changes only, and refuses a shop that is still in setup", async () => {
    web.shop(SHOP_A).enabled = false;
    expect(webChatStateSchema.parse((await as(OWNER, "get", base())).body)).toEqual({
      enabled: false,
      slug: "alpha-store",
      can_enable: true,
    });
    expect((await as(OWNER, "put", base(), { enabled: true })).body.enabled).toBe(true);
    await as(OWNER, "put", base(), { enabled: true });
    expect((await as(OWNER, "put", base(), { enabled: false })).body.enabled).toBe(false);
    expect(env.audits.map((x) => x.action)).toEqual(["web_chat.enable", "web_chat.disable"]);
    const setup = await as(OWNER, "put", base(SETUP_SHOP), { enabled: true });
    expect([setup.status, setup.body.code]).toEqual([409, "shop_not_active"]);
  });

  it("refuses extra fields (a shop id in the body) and a body that is not a boolean", async () => {
    for (const body of [{ enabled: true, shop_id: SHOP_B }, { enabled: "yes" }, {}]) {
      expect((await as(OWNER, "put", base(), body)).status, JSON.stringify(body)).toBe(422);
    }
    expect(setWebChatRequestSchema.safeParse({ enabled: true, extra: 1 }).success).toBe(false);
  });
});
