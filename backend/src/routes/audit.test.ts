import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS, auditPageSchema, problemSchema } from "@chatdukan/shared";
import type { AuditEntry } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { FakeAuditStore } from "../test-support/fake-audit-store.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let app: ReturnType<typeof createApp>;
let ids: FakeIdentityStore;
let audit: FakeAuditStore;
let sign: (sub: string) => Promise<string>;

function entry(id: number): AuditEntry {
  return {
    id: String(id),
    created_at: "2026-11-01T10:00:00.000Z",
    actor_type: "user",
    actor_id: OWNER,
    agent_run_id: null,
    approved_by: null,
    action: "integration.credential.set",
    entity_type: "integration_account",
    entity_id: "acc",
    before: null,
    after: { key_id: "main", key_version: 1 },
    request_id: null,
  };
}

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  const verifier = createJwksVerifier({
    getKey: createLocalJWKSet({ keys: [jwk] }),
    issuer: ISSUER,
  });
  ids = new FakeIdentityStore();
  ids.addMembership(OWNER, ids.makeShop(SHOP_A, "Alpha"), "owner", PERMISSIONS);
  ids.addMembership(OWNER, ids.makeShop(SHOP_B, "Beta"), "owner", PERMISSIONS);
  ids.addMembership(STAFF, ids.makeShop(SHOP_A, "Alpha"), "staff", ["shop.read", "orders.read"]);
  audit = new FakeAuditStore();
  audit.rows.set(
    SHOP_A,
    Array.from({ length: 7 }, (_, i) => entry(100 - i)),
  );
  audit.rows.set(SHOP_B, [entry(5)]);
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    auditStore: audit,
  });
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

const get = async (user: string, path: string) =>
  request(app)
    .get(path)
    .set("Authorization", `Bearer ${await sign(user)}`);

describe("GET /v1/shops/:shopId/audit", () => {
  it("needs a sign-in", async () => {
    expect((await request(app).get(`/v1/shops/${SHOP_A}/audit`)).status).toBe(401);
  });

  it("gives a member with audit.read the newest entries first", async () => {
    const res = await get(OWNER, `/v1/shops/${SHOP_A}/audit?limit=3`);
    expect(res.status).toBe(200);
    const page = auditPageSchema.parse(res.body);
    expect(page.entries.map((e) => e.id)).toEqual(["100", "99", "98"]);
    expect(page.next_before).toBe("98");
  });

  it("pages with `before` until the end", async () => {
    const res = await get(OWNER, `/v1/shops/${SHOP_A}/audit?limit=5&before=98`);
    const page = auditPageSchema.parse(res.body);
    expect(page.entries.map((e) => e.id)).toEqual(["97", "96", "95", "94"]);
    expect(page.next_before).toBeNull();
  });

  it("refuses a member without audit.read (403)", async () => {
    const res = await get(STAFF, `/v1/shops/${SHOP_A}/audit`);
    expect(res.status).toBe(403);
    expect(problemSchema.parse(res.body).code).toBe("forbidden");
  });

  it("answers 404 for a stranger, an unknown shop and a malformed id (same answer for all)", async () => {
    for (const path of [
      `/v1/shops/${SHOP_A}/audit`,
      `/v1/shops/${SHOP_B}/audit`,
      "/v1/shops/not-a-uuid/audit",
    ]) {
      const res = await get(STRANGER, path);
      expect(res.status).toBe(404);
    }
    // the owner of A and B is not a member of a third shop
    expect((await get(OWNER, "/v1/shops/cccccccc-cccc-4ccc-8ccc-cccccccccccc/audit")).status).toBe(
      404,
    );
  });

  it("never reads another shop's rows: the shop id given to the store comes from the membership", async () => {
    audit.calls.length = 0;
    await get(OWNER, `/v1/shops/${SHOP_B}/audit`);
    expect(audit.calls).toHaveLength(1);
    expect(audit.calls[0]!.shopId).toBe(SHOP_B);
    expect(audit.calls[0]!.userId).toBe(OWNER);
  });

  it("validates limit and before (422)", async () => {
    for (const q of [
      "limit=0",
      "limit=101",
      "limit=abc",
      "limit=1.5",
      "before=abc",
      "before=-1",
      "before=1&before=2",
    ]) {
      const res = await get(OWNER, `/v1/shops/${SHOP_A}/audit?${q}`);
      expect(res.status, q).toBe(422);
    }
  });

  it("has no write routes", async () => {
    const token = `Bearer ${await sign(OWNER)}`;
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await request(app)
        [method](`/v1/shops/${SHOP_A}/audit`)
        .set("Authorization", token)
        .send({});
      expect([404, 405]).toContain(res.status);
    }
  });
});
