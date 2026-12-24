import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS, assistantSetupSchema } from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { SetupService } from "../modules/ai/setup/index.js";
import { toSetup } from "../modules/ai/setup/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 125: the assistant set-up routes with a fake service. Written without running (express, supertest, jose were not installable here): NOT run.
const ISSUER = "https://example.supabase.co/auth/v1";
const OWNER = "11111111-1111-4111-8111-111111111111"; // all permissions
const STAFF = "22222222-2222-4222-8222-222222222222"; // no ai.manage
const OUTSIDER = "44444444-4444-4444-8444-444444444444";
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SHOP = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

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
  ids.addMembership(STAFF, shop, "staff", ["shop.read", "orders.read", "payments.read"]);
  ids.addMembership(OUTSIDER, other, "owner", PERMISSIONS);
  const setup: SetupService = {
    get: async (u, s) => {
      calls.push(`get ${u} ${s}`);
      return toSetup(null, []);
    },
    setAssistant: async (u, s, i) => {
      calls.push(`agent ${u} ${s} ${JSON.stringify(i)}`);
      return toSetup(
        { id: "a", status: i.status, autonomyLevel: i.autonomy_level, configVersion: 1 },
        [],
      );
    },
    setToolGrant: async (u, s, k, i) => {
      const e = i.enabled;
      calls.push(`tool ${u} ${s} ${k} ${e}${i.limits ? ` ${JSON.stringify(i.limits)}` : ""}`);
      if (k === "shop.secret_tool") throw new HttpError(404, "tool_not_found", "no");
      return toSetup({ id: "a", status: "active", autonomyLevel: 1, configVersion: 1 }, [
        { toolKey: k, enabled: e, limits: i.limits ?? {} },
      ]);
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: ids,
    assistantSetupService: setup,
  });
});

const base = `/v1/shops/${SHOP}/ai/assistant-setup`;
const as = async (user: string, method: "get" | "put", path = "", body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};

describe("assistant set-up routes", () => {
  it("every route needs a sign-in and ai.manage; a stranger gets nothing", async () => {
    for (const [m, p] of [
      ["get", ""],
      ["put", "/agent"],
      ["put", "/tools/shop.sales_summary"],
    ] as const) {
      expect((await request(app)[m](base + p)).status, p).toBe(401);
      expect((await as(STAFF, m, p, m === "put" ? { enabled: true } : undefined)).status, p).toBe(
        403,
      );
      expect([403, 404]).toContain(
        (await as(OUTSIDER, m, p, m === "put" ? { enabled: true } : undefined)).status,
      );
    }
    expect(calls).toEqual([]);
  });
  it("reads the set-up in snake case", async () => {
    const r = await as(OWNER, "get");
    expect(r.status).toBe(200);
    const body = assistantSetupSchema.parse(r.body);
    expect(body.assistant).toBeNull();
    expect(body.tools).toHaveLength(13);
    expect(calls).toEqual([`get ${OWNER} ${SHOP}`]);
  });
  it("sets the assistant; the shop and the person come from the membership only", async () => {
    const r = await as(OWNER, "put", "/agent", { status: "active", autonomy_level: 1 });
    expect(r.status).toBe(200);
    expect(r.body.assistant).toEqual({ status: "active", autonomy_level: 1, config_version: 1 });
    expect(calls).toEqual([
      `agent ${OWNER} ${SHOP} ${JSON.stringify({ status: "active", autonomy_level: 1 })}`,
    ]);
  });
  it("level 4, an unknown status, an agent id, a shop id or any extra key is a 422 and reaches no service", async () => {
    for (const b of [
      { status: "active", autonomy_level: 4 },
      { status: "on", autonomy_level: 1 },
      { status: "active", autonomy_level: 1, agent_id: "x" },
      { status: "active", autonomy_level: 1, shop_id: OTHER_SHOP },
      { status: "active", autonomy_level: 1, kind: "company_assistant" },
      {},
    ]) {
      expect((await as(OWNER, "put", "/agent", b)).status, JSON.stringify(b)).toBe(422);
    }
    expect(calls).toEqual([]);
  });
  it("grants and removes a tool; limits and extra keys are refused; an unknown tool is a 404", async () => {
    const on = await as(OWNER, "put", "/tools/shop.sales_summary", { enabled: true });
    expect(on.status).toBe(200);
    expect(on.body.tools.find((t: { key: string }) => t.key === "shop.sales_summary").enabled).toBe(
      true,
    );
    expect(calls[0]).toBe(`tool ${OWNER} ${SHOP} shop.sales_summary true`);
    for (const b of [
      {},
      { enabled: "yes" },
      { enabled: true, limits: { max: 5 } },
      { enabled: true, granted_by: OWNER },
    ])
      expect(
        (await as(OWNER, "put", "/tools/shop.sales_summary", b)).status,
        JSON.stringify(b),
      ).toBe(422);
    expect((await as(OWNER, "put", "/tools/shop.secret_tool", { enabled: true })).status).toBe(404);
    expect((await as(OWNER, "put", "/tools/NOT_A_KEY", { enabled: true })).status).toBe(404);
    expect(calls).toHaveLength(2);
  });
});
