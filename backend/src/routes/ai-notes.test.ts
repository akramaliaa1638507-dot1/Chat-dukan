import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, listAiNotesResponseSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { NotesService } from "../modules/ai/notes/index.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 136: the assistant notes route with a fake service. Written without running (express, supertest, jose were not installable here): NOT run.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const NO_CHAT = "22222222-2222-4222-8222-222222222222"; // no conversations.read
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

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
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const notes: NotesService = {
    list: async (u, s, c, l) => {
      calls.push(`list ${u} ${s} ${c} ${l}`);
      return [
        {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          conversationId: c,
          kind: "note" as const,
          text: "Prefers Urdu.",
          createdAt: "2026-12-17T10:00:00.000Z",
        },
      ];
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    notesService: notes,
  });
});

const get = async (user: string, shop: string, query: string) =>
  request(app)
    .get(`/v1/shops/${shop}/ai/notes${query}`)
    .set("Authorization", `Bearer ${await sign(user)}`);

describe("assistant notes route", () => {
  it("lists the notes of one conversation for a person with conversations.read, newest first as the service gives them", async () => {
    const r = await get(OWNER, SHOP, `?conversation_id=${CONV}`);
    expect(r.status).toBe(200);
    expect(listAiNotesResponseSchema.parse(r.body).notes).toEqual([
      {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        conversation_id: CONV,
        kind: "note",
        text: "Prefers Urdu.",
        created_at: "2026-12-17T10:00:00.000Z",
      },
    ]);
    expect(calls).toEqual([`list ${OWNER} ${SHOP} ${CONV} 50`]);
  });
  it("passes a page size", async () => {
    await get(OWNER, SHOP, `?conversation_id=${CONV}&limit=5`);
    expect(calls).toEqual([`list ${OWNER} ${SHOP} ${CONV} 5`]);
  });
  it("is refused without conversations.read, for a person of another shop, and without sign-in; nothing is read", async () => {
    expect((await get(NO_CHAT, SHOP, `?conversation_id=${CONV}`)).status).toBe(403);
    expect((await get(OUTSIDER, SHOP, `?conversation_id=${CONV}`)).status).toBe(404);
    expect(
      (await request(app).get(`/v1/shops/${SHOP}/ai/notes?conversation_id=${CONV}`)).status,
    ).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it("needs the conversation id, and takes no shop or agent from the query", async () => {
    expect((await get(OWNER, SHOP, "")).status).toBe(422);
    expect((await get(OWNER, SHOP, `?conversation_id=${CONV}&shop_id=${OTHER_SHOP}`)).status).toBe(
      422,
    );
    expect((await get(OWNER, SHOP, "?conversation_id=nope")).status).toBe(422);
    expect(calls).toHaveLength(0);
  });
  it("has no route that writes: post, put, patch and delete are not found", async () => {
    for (const m of ["post", "put", "patch", "delete"] as const) {
      const r = await request(app)
        [m](`/v1/shops/${SHOP}/ai/notes`)
        .set("Authorization", `Bearer ${await sign(OWNER)}`)
        .send({});
      expect(r.status, m).toBe(404);
    }
  });
});
