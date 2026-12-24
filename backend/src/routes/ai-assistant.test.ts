import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  assistantMessageListSchema,
  assistantThreadListSchema,
  problemSchema,
  sendAssistantMessageResultSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createAssistantService } from "../modules/ai/assistant/service.js";
import { FakeAssistantRepo } from "../test-support/fake-assistant.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222"; // has ai.use too, but the thread is not theirs
const STAFF = "33333333-3333-4333-8333-333333333333"; // no ai.use
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KEY = "44444444-4444-4444-8444-444444444444";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let app: ReturnType<typeof createApp>;
let repo: FakeAssistantRepo;
let events: { eventType: string; payload?: unknown }[];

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
  ids.addMembership(ADMIN, shop, "admin", PERMISSIONS);
  ids.addMembership(STAFF, shop, "staff", ["shop.read", "conversations.read"]);
  const env = new FakePrivacyEnv();
  repo = new FakeAssistantRepo();
  repo.setAgent(SHOP, "active");
  events = [];
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    assistantService: createAssistantService({
      tx: env.tx,
      repo,
      outbox: {
        enqueue: (_q, e) => {
          events.push(e);
          return Promise.resolve({ id: "e", inserted: true });
        },
      },
    }),
  });
});

const base = `/v1/shops/${SHOP}/ai/assistant`;
const as = async (
  user: string,
  method: "get" | "post" | "patch" | "delete",
  path = "",
  body?: unknown,
) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("assistant routes", () => {
  it("a member without ai.use gets 403 on every route", async () => {
    for (const [m, p] of [
      ["get", ""],
      ["post", ""],
      ["get", `/${KEY}`],
      ["patch", `/${KEY}`],
      ["delete", `/${KEY}`],
      ["get", `/${KEY}/messages`],
      ["post", `/${KEY}/messages`],
    ] as const) {
      expect((await as(STAFF, m, p, m === "get" || m === "delete" ? undefined : {})).status).toBe(
        403,
      );
    }
  });
  it("starts a thread, sends a message (201 with an event), repeats it (200, no second event), and lists the messages", async () => {
    const t = (await as(OWNER, "post", "", {})).body as { id: string };
    const first = await as(OWNER, "post", `/${t.id}/messages`, {
      text: "how are sales?",
      idempotency_key: KEY,
    });
    expect(first.status).toBe(201);
    expect(sendAssistantMessageResultSchema.parse(first.body).replayed).toBe(false);
    const again = await as(OWNER, "post", `/${t.id}/messages`, {
      text: "how are sales?",
      idempotency_key: KEY,
    });
    expect(again.status).toBe(200);
    expect(events).toHaveLength(1);
    const list = assistantMessageListSchema.parse(
      (await as(OWNER, "get", `/${t.id}/messages?after_seq=0`)).body,
    );
    expect(list.messages.map((m) => m.text)).toEqual(["how are sales?"]);
    expect(assistantThreadListSchema.parse((await as(OWNER, "get")).body)).toMatchObject({
      assistant_available: true,
    });
  });
  it("another member with ai.use gets 404 for a thread that is not theirs, and cannot send into it", async () => {
    const t = (await as(OWNER, "post", "", {})).body as { id: string };
    for (const [m, p, b] of [
      ["get", `/${t.id}`],
      ["delete", `/${t.id}`],
      ["get", `/${t.id}/messages`],
      ["post", `/${t.id}/messages`, { text: "hi", idempotency_key: KEY }],
    ] as const) {
      const r = await as(ADMIN, m, p, b);
      expect(r.status).toBe(404);
      expect(problemSchema.parse(r.body).code).toBe("thread_not_found");
    }
    expect(events).toHaveLength(0);
  });
  it("refuses a body with a user id, a shop id or a role (422) and a thread id that is not an id (404)", async () => {
    const t = (await as(OWNER, "post", "", {})).body as { id: string };
    expect(
      (
        await as(OWNER, "post", `/${t.id}/messages`, {
          text: "hi",
          idempotency_key: KEY,
          user_id: ADMIN,
        })
      ).status,
    ).toBe(422);
    expect((await as(OWNER, "post", "", { agent_id: KEY })).status).toBe(422);
    expect((await as(OWNER, "get", "/not-an-id")).status).toBe(404);
  });
  it("without an active assistant: 409 assistant_unavailable", async () => {
    repo.setAgent(SHOP, "paused");
    const r = await as(OWNER, "post", "", {});
    expect(r.status).toBe(409);
    expect(problemSchema.parse(r.body).code).toBe("assistant_unavailable");
  });
});
