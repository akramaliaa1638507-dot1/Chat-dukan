import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, memoryItemSchema, memoryListSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createMemoryService } from "../modules/ai/memory/service.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakeMemoryRepo } from "../test-support/fake-memory.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // ai.use and ai.manage
const READER = "22222222-2222-4222-8222-222222222222"; // ai.use only
const STAFF = "33333333-3333-4333-8333-333333333333"; // neither
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MISSING = "44444444-4444-4444-8444-444444444444";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let app: ReturnType<typeof createApp>;
let repo: FakeMemoryRepo;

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
  ids.addMembership(READER, shop, "staff", ["shop.read", "ai.use"]);
  ids.addMembership(STAFF, shop, "staff", ["shop.read", "conversations.read"]);
  repo = new FakeMemoryRepo();
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    memoryService: createMemoryService({ tx: new FakePrivacyEnv().tx, repo }),
  });
});

const base = `/v1/shops/${SHOP}/ai/memory`;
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

describe("assistant memory routes", () => {
  it("a member without ai.use gets 403 on every route", async () => {
    for (const [m, p] of [
      ["get", ""],
      ["post", ""],
      ["patch", `/${MISSING}`],
      ["delete", `/${MISSING}`],
    ] as const) {
      expect((await as(STAFF, m, p, m === "get" || m === "delete" ? undefined : {})).status).toBe(
        403,
      );
    }
  });
  it("a member with ai.use only reads, and gets 403 on every write", async () => {
    repo.seed(SHOP, "business_fact", "We close on Fridays");
    const list = memoryListSchema.parse((await as(READER, "get")).body);
    expect(list.items).toHaveLength(1);
    const id = list.items[0]?.id ?? "";
    expect(
      (await as(READER, "post", "", { kind: "business_fact", content: "Reader writes" })).status,
    ).toBe(403);
    expect((await as(READER, "patch", `/${id}`, { content: "Reader edits" })).status).toBe(403);
    expect((await as(READER, "delete", `/${id}`)).status).toBe(403);
    expect(repo.items).toHaveLength(1);
  });
  it("adds (201), refuses the same text (409), changes and renews, and deletes (204)", async () => {
    const made = await as(OWNER, "post", "", {
      kind: "merchant_preference",
      content: "  Always   greet in Urdu ",
    });
    expect(made.status).toBe(201);
    const item = memoryItemSchema.parse(made.body);
    expect(item.content).toBe("Always greet in Urdu");
    expect(
      (
        await as(OWNER, "post", "", {
          kind: "merchant_preference",
          content: "Always greet in Urdu",
        })
      ).status,
    ).toBe(409);
    const changed = await as(OWNER, "patch", `/${item.id}`, {
      content: "Greet in Urdu or English",
      renew: true,
    });
    expect(changed.status).toBe(200);
    expect(memoryItemSchema.parse(changed.body).content).toBe("Greet in Urdu or English");
    expect((await as(OWNER, "delete", `/${item.id}`)).status).toBe(204);
    expect(repo.items).toHaveLength(0);
  });
  it("refuses an email, a long number, a key, an unknown field and an empty change (422)", async () => {
    for (const content of [
      "Mail ali@example.com",
      "Call 0300 1234567",
      "key abcdefghijklmnopqrstuvwxyzabcdef12",
    ]) {
      expect((await as(OWNER, "post", "", { kind: "business_fact", content })).status).toBe(422);
    }
    expect(
      (
        await as(OWNER, "post", "", {
          kind: "business_fact",
          content: "Fine text",
          shop_id: OTHER_SHOP,
        })
      ).status,
    ).toBe(422);
    expect((await as(OWNER, "post", "", { kind: "other", content: "Fine text" })).status).toBe(422);
    const id = repo.seed(SHOP, "business_fact", "Existing item");
    expect((await as(OWNER, "patch", `/${id}`, {})).status).toBe(422);
  });
  it("an item of another shop, an unknown id and a malformed id are all 404", async () => {
    const foreign = repo.seed(OTHER_SHOP, "business_fact", "Not yours");
    for (const id of [foreign, MISSING, "not-a-uuid"]) {
      expect((await as(OWNER, "patch", `/${id}`, { content: "Hacked text" })).status).toBe(404);
      expect((await as(OWNER, "delete", `/${id}`)).status).toBe(404);
    }
    expect(repo.items.find((i) => i.id === foreign)?.content).toBe("Not yours");
  });
});
