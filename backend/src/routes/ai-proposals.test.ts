import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, proposalItemSchema, proposalListSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import { createProposalsService } from "../modules/ai/proposals/api-service.js";
import { ToolRegistry } from "../modules/ai/tools/registry.js";
import { fakeSensitiveTool } from "../modules/ai/tools/test-tool.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";
import { FakePrivacyEnv } from "../test-support/fake-privacy.js";
import { FakeProposalApiRepo } from "../test-support/fake-proposals.js";

const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // everything
const READER = "22222222-2222-4222-8222-222222222222"; // ai.use only
const APPROVER = "33333333-3333-4333-8333-333333333333"; // ai.approve but not orders.approve
const STAFF = "44444444-4444-4444-8444-444444444444"; // neither
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MISSING = "55555555-5555-4555-8555-555555555555";

let sign: (sub: string) => Promise<string>;
let verifier: ReturnType<typeof createJwksVerifier>;
let app: ReturnType<typeof createApp>;
let repo: FakeProposalApiRepo;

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
  ids.addMembership(APPROVER, shop, "staff", ["shop.read", "ai.use", "ai.approve"]);
  ids.addMembership(STAFF, shop, "staff", ["shop.read", "conversations.read"]);
  repo = new FakeProposalApiRepo();
  const registry = new ToolRegistry();
  registry.register(fakeSensitiveTool());
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    proposalsService: createProposalsService({
      tx: new FakePrivacyEnv().tx,
      repo,
      registry,
      outbox: { enqueue: async () => ({ id: "e", inserted: true }) },
    }),
  });
});

const base = `/v1/shops/${SHOP}/ai/proposals`;
const as = async (user: string, method: "get" | "post", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("action proposal routes", () => {
  it("a member without ai.use gets 403 on every route", async () => {
    for (const [m, p] of [
      ["get", ""],
      ["get", `/${MISSING}`],
      ["post", `/${MISSING}/approve`],
      ["post", `/${MISSING}/reject`],
      ["post", `/${MISSING}/cancel`],
    ] as const) {
      expect((await as(STAFF, m, p, m === "post" ? {} : undefined)).status).toBe(403);
    }
  });
  it("a member with ai.use only reads, and gets 403 on every decision", async () => {
    const id = repo.seed(SHOP);
    expect(proposalListSchema.parse((await as(READER, "get")).body).items).toHaveLength(1);
    expect(proposalItemSchema.parse((await as(READER, "get", `/${id}`)).body).id).toBe(id);
    for (const d of ["approve", "reject", "cancel"])
      expect((await as(READER, "post", `/${id}/${d}`, {})).status).toBe(403);
    expect(repo.items[0]!.status).toBe("proposed");
  });
  it("the list can be filtered by status, and an unknown status or query key is 422", async () => {
    repo.seed(SHOP);
    repo.seed(SHOP, { status: "rejected" });
    expect(
      proposalListSchema.parse((await as(READER, "get", "?status=rejected")).body).items,
    ).toHaveLength(1);
    expect((await as(READER, "get", "?status=bogus")).status).toBe(422);
    expect((await as(READER, "get", "?shop_id=x")).status).toBe(422);
  });
  it("an approver with ai.approve rejects and cancels, but cannot approve what the tool needs another permission for", async () => {
    const a = repo.seed(SHOP);
    const b = repo.seed(SHOP);
    const c = repo.seed(SHOP);
    expect(
      proposalItemSchema.parse((await as(APPROVER, "post", `/${a}/reject`, {})).body),
    ).toMatchObject({ status: "rejected", decided_by: APPROVER });
    expect(
      proposalItemSchema.parse((await as(APPROVER, "post", `/${b}/cancel`, {})).body).status,
    ).toBe("cancelled");
    expect((await as(APPROVER, "post", `/${c}/approve`, {})).status).toBe(403);
    expect(repo.items.find((i) => i.id === c)!.status).toBe("proposed");
  });
  it("the owner approves, and a second decision is 409 proposal_not_waiting", async () => {
    const id = repo.seed(SHOP);
    const ok = await as(OWNER, "post", `/${id}/approve`, {});
    expect(ok.status).toBe(200);
    expect(proposalItemSchema.parse(ok.body)).toMatchObject({
      status: "approved",
      decided_by: OWNER,
    });
    const again = await as(OWNER, "post", `/${id}/reject`, {});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("proposal_not_waiting");
  });
  it("an expired proposal is 409 proposal_expired", async () => {
    const id = repo.seed(SHOP, { expiresInMs: -1000 });
    const r = await as(OWNER, "post", `/${id}/approve`, {});
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("proposal_expired");
  });
  it("a decision takes no body: any field is 422", async () => {
    const id = repo.seed(SHOP);
    expect((await as(OWNER, "post", `/${id}/approve`, { shop_id: OTHER_SHOP })).status).toBe(422);
    expect((await as(OWNER, "post", `/${id}/approve`, { status: "executed" })).status).toBe(422);
    expect(repo.items[0]!.status).toBe("proposed");
  });
  it("a proposal of another shop, a malformed id and a missing id are all 404", async () => {
    const other = repo.seed(OTHER_SHOP);
    for (const id of [other, MISSING, "not-a-uuid"]) {
      expect((await as(OWNER, "get", `/${id}`)).status).toBe(404);
      expect((await as(OWNER, "post", `/${id}/approve`, {})).status).toBe(404);
    }
    expect(repo.items[0]!.status).toBe("proposed");
    expect(proposalListSchema.parse((await as(OWNER, "get")).body).items).toHaveLength(0);
  });
});
