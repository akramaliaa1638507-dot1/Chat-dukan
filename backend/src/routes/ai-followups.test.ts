import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  followupDoneResponseSchema,
  listFollowupsResponseSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { FollowupsService } from "../modules/ai/followups/index.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 143: the follow-up tasks routes with a fake service. Written without running (express, supertest, jose were not installable here): NOT run.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const NO_CHAT = "22222222-2222-4222-8222-222222222222"; // no conversations.read
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TASK = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const READER = "33333333-3333-4333-8333-333333333333"; // conversations.read but not messages.send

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

beforeEach(() => {
  calls = [];
  const ids = new FakeIdentityStore();
  const shop = { ...ids.makeShop(SHOP, "Alpha"), status: "active" as const };
  const other = { ...ids.makeShop(OTHER_SHOP, "Beta"), status: "active" as const };
  ids.addMembership(OWNER, shop, "owner", PERMISSIONS);
  ids.addMembership(NO_CHAT, shop, "staff", ["shop.read", "orders.read"]);
  ids.addMembership(READER, shop, "staff", ["shop.read", "conversations.read"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const task = (c: string, status: "open" | "done") => ({
    id: TASK,
    conversationId: c,
    title: "Call Ali",
    dueAt: null,
    status,
    doneAt: status === "done" ? "2026-12-20T11:00:00.000Z" : null,
    createdAt: "2026-12-20T10:00:00.000Z",
  });
  const followups: FollowupsService = {
    list: async (u, s, c, l) => {
      calls.push(`list ${u} ${s} ${c} ${l}`);
      return [task(c, "open")];
    },
    markDone: async (u, s, id) => {
      calls.push(`done ${u} ${s} ${id}`);
      return task(CONV, "done");
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    followupsService: followups,
  });
});

const base = (shop: string) => `/v1/shops/${shop}/ai/followups`;
const get = async (user: string, shop: string, query: string) =>
  request(app)
    .get(`${base(shop)}${query}`)
    .set("Authorization", `Bearer ${await sign(user)}`);
const post = async (user: string, shop: string, path: string, body: object = {}) =>
  request(app)
    .post(`${base(shop)}${path}`)
    .set("Authorization", `Bearer ${await sign(user)}`)
    .send(body);

describe("follow-up tasks routes", () => {
  it("lists the tasks of one conversation for a person with conversations.read", async () => {
    const r = await get(READER, SHOP, `?conversation_id=${CONV}`);
    expect(r.status).toBe(200);
    expect(listFollowupsResponseSchema.parse(r.body).tasks).toEqual([
      {
        id: TASK,
        conversation_id: CONV,
        title: "Call Ali",
        due_at: null,
        status: "open",
        done_at: null,
        created_at: "2026-12-20T10:00:00.000Z",
      },
    ]);
    expect(calls).toEqual([`list ${READER} ${SHOP} ${CONV} 50`]);
  });
  it("listing is refused without conversations.read, for another shop's person and without sign-in; the query takes only the conversation and a page size", async () => {
    expect((await get(NO_CHAT, SHOP, `?conversation_id=${CONV}`)).status).toBe(403);
    expect((await get(OUTSIDER, SHOP, `?conversation_id=${CONV}`)).status).toBe(404);
    expect((await request(app).get(`${base(SHOP)}?conversation_id=${CONV}`)).status).toBe(401);
    expect((await get(OWNER, SHOP, "")).status).toBe(422);
    expect((await get(OWNER, SHOP, `?conversation_id=${CONV}&shop_id=${OTHER_SHOP}`)).status).toBe(
      422,
    );
    expect(calls).toHaveLength(0);
  });
  it("finishing a task needs messages.send, takes an empty body, and answers the done task", async () => {
    const r = await post(OWNER, SHOP, `/${TASK}/done`);
    expect(r.status).toBe(200);
    expect(followupDoneResponseSchema.parse(r.body).task).toMatchObject({
      id: TASK,
      status: "done",
      done_at: "2026-12-20T11:00:00.000Z",
    });
    expect(calls).toEqual([`done ${OWNER} ${SHOP} ${TASK}`]);
  });
  it("finishing is refused for a reader without messages.send, for another shop's person and without sign-in; a body with fields is refused; nothing is changed", async () => {
    expect((await post(READER, SHOP, `/${TASK}/done`)).status).toBe(403);
    expect((await post(NO_CHAT, SHOP, `/${TASK}/done`)).status).toBe(403);
    expect((await post(OUTSIDER, SHOP, `/${TASK}/done`)).status).toBe(404);
    expect(
      (
        await request(app)
          .post(`${base(SHOP)}/${TASK}/done`)
          .send({})
      ).status,
    ).toBe(401);
    expect((await post(OWNER, SHOP, `/${TASK}/done`, { status: "open" })).status).toBe(422);
    expect(calls).toHaveLength(0);
  });
  it("has no other route: nothing creates, edits, reopens or deletes a task", async () => {
    for (const [m, path] of [
      ["post", ""],
      ["put", `/${TASK}`],
      ["patch", `/${TASK}`],
      ["delete", `/${TASK}`],
      ["post", `/${TASK}/open`],
      ["post", `/${TASK}/reopen`],
    ] as const) {
      const r = await request(app)
        [m](`${base(SHOP)}${path}`)
        .set("Authorization", `Bearer ${await sign(OWNER)}`)
        .send({});
      expect(r.status, `${m} ${path}`).toBe(404);
    }
  });
});
