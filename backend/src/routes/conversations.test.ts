import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  conversationPageSchema,
  conversationSummarySchema,
  messagePageSchema,
  problemSchema,
  sendMessageResultSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createConversationsService } from "../modules/conversations/service.js";
import { FakeChat } from "../test-support/fake-chat.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222"; // shop.read only
const VIEWER = "44444444-4444-4444-8444-444444444444"; // conversations.read only
const REPLIER = "55555555-5555-4555-8555-555555555555"; // conversations.read and messages.send, no assign
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "00000000-0000-4000-8000-0000000000c1";
const CONV = "00000000-0000-4000-8000-0000000000d1";
const KEY = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let env: FakePrivacyEnv;
let chat: FakeChat;
let app: ReturnType<typeof createApp>;
let ownerMembership: string;
let replierMembership: string;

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
  ids.addMembership(VIEWER, shop, "staff", ["shop.read", "conversations.read"]);
  ids.addMembership(REPLIER, shop, "staff", ["shop.read", "conversations.read", "messages.send"]);
  env = new FakePrivacyEnv();
  chat = new FakeChat(env);
  chat.seedCustomer(SHOP, CUSTOMER, { display_name: "Ayesha", phone_e164: "+923001234567" });
  chat.seedConversation(SHOP, CONV, CUSTOMER);
  chat.seedMessage(SHOP, CONV, { text: "Salam, price?" });
  ownerMembership = chat.seedMembership(SHOP, OWNER);
  replierMembership = chat.seedMembership(SHOP, REPLIER);
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    conversationsService: createConversationsService({ tx: env.tx, repo: chat.conversationsRepo }),
  });
});

const base = `/v1/shops/${SHOP}/conversations`;
const as = async (user: string, method: "get" | "post" | "patch", path: string, body?: unknown) => {
  const r = request(app)
    [method](path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("access", () => {
  it("needs a sign-in; conversations.read to read, messages.send to reply or change; a stranger gets 404", async () => {
    expect((await request(app).get(base)).status).toBe(401);
    expect((await as(STAFF, "get", base)).status).toBe(403);
    expect((await as(VIEWER, "get", base)).status).toBe(200);
    expect(
      (
        await as(VIEWER, "post", `${base}/${CONV}/messages`, {
          text: "hi",
          idempotency_key: KEY(1),
        })
      ).status,
    ).toBe(403);
    expect((await as(VIEWER, "patch", `${base}/${CONV}`, { status: "closed" })).status).toBe(403);
    expect((await as(VIEWER, "post", `${base}/${CONV}/read`)).status).toBe(200);
    expect((await as(STRANGER, "get", base)).status).toBe(404);
    expect((await as(STRANGER, "post", `${base}/${CONV}/messages`, {})).status).toBe(404);
  });
});

describe("inbox and thread", () => {
  it("lists with the shapes the screens will parse", async () => {
    const res = await as(VIEWER, "get", `${base}?unread=true`);
    const page = conversationPageSchema.parse(res.body);
    expect(page.total).toBe(1);
    expect(page.conversations[0]).toMatchObject({ customer_name: "Ayesha", unread_count: 1 });
    expect(page.conversations[0]?.last_message?.preview).toBe("Salam, price?");
  });

  it("reads one conversation and its messages; a bad id is 404 conversation_not_found", async () => {
    expect(
      conversationSummarySchema.parse((await as(VIEWER, "get", `${base}/${CONV}`)).body).id,
    ).toBe(CONV);
    expect(
      messagePageSchema.parse((await as(VIEWER, "get", `${base}/${CONV}/messages`)).body).messages,
    ).toHaveLength(1);
    for (const id of ["not-a-uuid", "00000000-0000-4000-8000-0000000000ee"]) {
      const res = await as(VIEWER, "get", `${base}/${id}`);
      expect(res.status).toBe(404);
      expect(problemSchema.parse(res.body).code).toBe("conversation_not_found");
    }
  });

  it("refuses unknown query keys and an unknown message cursor", async () => {
    expect((await as(VIEWER, "get", `${base}?shop_id=${SHOP}`)).status).toBe(422);
    expect(
      (
        await as(
          VIEWER,
          "get",
          `${base}/${CONV}/messages?before=00000000-0000-4000-8000-0000000000ee`,
        )
      ).status,
    ).toBe(422);
  });
});

describe("reply", () => {
  it("stores it queued with 201, answers a repeat of the same key with 200, and refuses a bad body", async () => {
    const first = await as(REPLIER, "post", `${base}/${CONV}/messages`, {
      text: "Salam, Rs 1500",
      idempotency_key: KEY(1),
    });
    expect(first.status).toBe(201);
    expect(sendMessageResultSchema.parse(first.body).message.delivery_status).toBe("queued");
    const again = await as(REPLIER, "post", `${base}/${CONV}/messages`, {
      text: "Salam, Rs 1500",
      idempotency_key: KEY(1),
    });
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
    expect(chat.store.messages.filter((m) => m.direction === "out")).toHaveLength(1);
    expect(
      (await as(REPLIER, "post", `${base}/${CONV}/messages`, { text: "", idempotency_key: KEY(2) }))
        .status,
    ).toBe(422);
    expect(
      (
        await as(REPLIER, "post", `${base}/${CONV}/messages`, {
          text: "x",
          idempotency_key: "not-a-uuid",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await as(REPLIER, "post", `${base}/${CONV}/messages`, {
          text: "x",
          idempotency_key: KEY(3),
          direction: "in",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await as(REPLIER, "post", `${base}/${CONV}/messages`, {
          text: "x".repeat(4097),
          idempotency_key: KEY(4),
        })
      ).status,
    ).toBe(422);
  });
});

describe("change", () => {
  it("changes status and AI mode, and refuses an unknown value, a shop id and an empty body", async () => {
    const ok = await as(REPLIER, "patch", `${base}/${CONV}`, {
      status: "closed",
      ai_mode: "paused",
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: "closed", ai_mode: "paused" });
    expect((await as(REPLIER, "patch", `${base}/${CONV}`, { status: "deleted" })).status).toBe(422);
    expect((await as(REPLIER, "patch", `${base}/${CONV}`, { shop_id: SHOP })).status).toBe(422);
    expect((await as(REPLIER, "patch", `${base}/${CONV}`, {})).status).toBe(422);
  });

  it("assigning: yourself needs messages.send only; another member needs conversations.assign (403 for the replier, ok for the owner)", async () => {
    expect(
      (await as(REPLIER, "patch", `${base}/${CONV}`, { assigned_membership_id: "me" })).body
        .assigned_membership_id,
    ).toBe(replierMembership);
    expect(
      (await as(REPLIER, "patch", `${base}/${CONV}`, { assigned_membership_id: ownerMembership }))
        .status,
    ).toBe(403);
    expect(
      (await as(OWNER, "patch", `${base}/${CONV}`, { assigned_membership_id: ownerMembership }))
        .body.assigned_membership_id,
    ).toBe(ownerMembership);
  });
});
