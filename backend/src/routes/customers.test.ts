import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  customerDetailSchema,
  customerPageSchema,
  problemSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createCustomersService } from "../modules/customers/service.js";
import { FakeChat } from "../test-support/fake-chat.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222"; // shop.read only
const VIEWER = "44444444-4444-4444-8444-444444444444"; // conversations.read only
const REPLIER = "55555555-5555-4555-8555-555555555555"; // conversations.read and messages.send
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const C1 = "00000000-0000-4000-8000-0000000000c1";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let env: FakePrivacyEnv;
let chat: FakeChat;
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
  ids.addMembership(VIEWER, shop, "staff", ["shop.read", "conversations.read"]);
  ids.addMembership(REPLIER, shop, "staff", ["shop.read", "conversations.read", "messages.send"]);
  env = new FakePrivacyEnv();
  chat = new FakeChat(env);
  chat.seedCustomer(SHOP, C1, { display_name: "Ayesha", phone_e164: "+923001234567" });
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    customersService: createCustomersService({ tx: env.tx, repo: chat.customersRepo }),
  });
});

const base = `/v1/shops/${SHOP}/customers`;
const as = async (
  user: string,
  method: "get" | "post" | "patch" | "delete",
  path: string,
  body?: unknown,
) => {
  const r = request(app)
    [method](path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("access", () => {
  it("needs a sign-in; conversations.read to read, messages.send to change; a stranger gets 404", async () => {
    expect((await request(app).get(base)).status).toBe(401);
    expect((await as(STAFF, "get", base)).status).toBe(403);
    expect((await as(VIEWER, "get", base)).status).toBe(200);
    expect((await as(VIEWER, "post", base, { display_name: "New" })).status).toBe(403);
    expect((await as(VIEWER, "patch", `${base}/${C1}`, { display_name: "X" })).status).toBe(403);
    expect(
      (
        await as(VIEWER, "post", `${base}/${C1}/addresses`, {
          country_code: "PK",
          city: "Lahore",
          line1: "House 1",
        })
      ).status,
    ).toBe(403);
    expect((await as(REPLIER, "post", base, { display_name: "New" })).status).toBe(201);
    expect((await as(STRANGER, "get", base)).status).toBe(404);
    expect((await as(STRANGER, "post", base, {})).status).toBe(404);
  });
});

describe("read", () => {
  it("lists and finds customers, with the shapes the screens will parse", async () => {
    const res = await as(VIEWER, "get", `${base}?q=ayesha`);
    expect(res.status).toBe(200);
    expect(customerPageSchema.parse(res.body).customers.map((c) => c.display_name)).toEqual([
      "Ayesha",
    ]);
    const one = await as(VIEWER, "get", `${base}/${C1}`);
    expect(customerDetailSchema.parse(one.body).phone_e164).toBe("+923001234567");
  });

  it("a malformed or unknown id is the same 404 (customer_not_found)", async () => {
    for (const id of ["not-a-uuid", "00000000-0000-4000-8000-0000000000ee"]) {
      const res = await as(VIEWER, "get", `${base}/${id}`);
      expect(res.status).toBe(404);
      expect(problemSchema.parse(res.body).code).toBe("customer_not_found");
    }
  });

  it("refuses an unknown query key", async () => {
    expect((await as(VIEWER, "get", `${base}?shop_id=${SHOP}`)).status).toBe(422);
    expect((await as(VIEWER, "get", `${base}?limit=1000`)).status).toBe(422);
  });
});

describe("write", () => {
  it("creates with a normalized number, 201; a bad number is 422; a used number is 409", async () => {
    const ok = await as(REPLIER, "post", base, { display_name: "Bilal", phone: "0301 7654321" });
    expect(ok.status).toBe(201);
    expect(customerDetailSchema.parse(ok.body).phone_e164).toBe("+923017654321");
    const bad = await as(REPLIER, "post", base, { phone: "12345" });
    expect(bad.status).toBe(422);
    expect(problemSchema.parse(bad.body).code).toBe("invalid_phone");
    const dup = await as(REPLIER, "post", base, { phone: "03001234567" });
    expect(dup.status).toBe(409);
    expect(problemSchema.parse(dup.body).code).toBe("phone_in_use");
  });

  it("refuses a shop id, an unknown field and an empty body (strict schemas)", async () => {
    expect((await as(REPLIER, "post", base, { display_name: "X", shop_id: SHOP })).status).toBe(
      422,
    );
    expect(
      (await as(REPLIER, "post", base, { display_name: "X", anonymized_at: "2026-01-01" })).status,
    ).toBe(422);
    expect((await as(REPLIER, "post", base, {})).status).toBe(422);
    expect((await as(REPLIER, "patch", `${base}/${C1}`, {})).status).toBe(422);
  });

  it("updates, and an address goes through add, change and delete", async () => {
    expect(
      (await as(REPLIER, "patch", `${base}/${C1}`, { display_name: "Ayesha K" })).body.display_name,
    ).toBe("Ayesha K");
    const added = await as(REPLIER, "post", `${base}/${C1}/addresses`, {
      country_code: "PK",
      city: "Lahore",
      line1: "House 1",
    });
    expect(added.status).toBe(201);
    expect(added.body.is_default).toBe(true);
    const id = added.body.id as string;
    expect(
      (await as(REPLIER, "patch", `${base}/${C1}/addresses/${id}`, { city: "Karachi" })).body.city,
    ).toBe("Karachi");
    expect((await as(REPLIER, "delete", `${base}/${C1}/addresses/${id}`)).status).toBe(204);
    expect((await as(REPLIER, "delete", `${base}/${C1}/addresses/${id}`)).status).toBe(404);
  });

  it("an unknown country is a validation error", async () => {
    expect(
      (
        await as(REPLIER, "post", `${base}/${C1}/addresses`, {
          country_code: "ZZ",
          city: "X",
          line1: "Y",
        })
      ).status,
    ).toBe(422);
  });

  it("there is no route to delete a customer", async () => {
    expect((await as(OWNER, "delete", `${base}/${C1}`)).status).toBe(404);
  });
});
