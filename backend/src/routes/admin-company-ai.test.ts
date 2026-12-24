import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adminCostListSchema,
  adminCreatedSchema,
  adminMeSchema,
  adminReportDetailSchema,
  adminReportListSchema,
} from "@chatdukan/shared";
import { createApp } from "../app.js";
import { createJwksVerifier } from "../auth/token-verifier.js";
import { loadConfig } from "../config.js";
import { createLogger } from "../logger.js";
import type { PlatformAdminService } from "../modules/platform-admin/index.js";
import { HttpError } from "../problem.js";
import { FakeIdentityStore } from "../test-support/fake-identity-store.js";

// Phase 97: the admin routes with a fake service. The roles are the database's job (tested in SQL); here the request shape, the person from the
// token only, the mapping to the service and back, and that the service's refusals reach the client.
const ISSUER = "https://example.supabase.co/auth/v1";
const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ID = "44444444-4444-4444-8444-444444444444";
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

const report = {
  id: ID,
  kind: "ai_cost" as const,
  periodStart: "2026-12-07",
  periodEnd: "2026-12-07",
  hasNarrative: true,
  narrativeChecked: true,
  deliveredAt: null,
  createdAt: "2026-12-08T05:30:00Z",
};
const cost = {
  id: ID,
  month: "2026-12-01",
  category: "hosting" as const,
  vendor: "Railway",
  amountMinor: 2500,
  currency: "USD",
  note: null,
  enteredBy: ADMIN,
  enteredAt: "2026-12-05T10:00:00Z",
  supersededBy: null,
};
const forbidden = () => Promise.reject(new HttpError(403, "forbidden", "Not allowed"));

beforeEach(() => {
  calls = [];
  const svc: PlatformAdminService = {
    whoami: async (u) => {
      calls.push(`whoami ${u}`);
      return { role: u === ADMIN ? "finance" : null };
    },
    listReports: async (u, q) => {
      calls.push(`reports ${u} ${JSON.stringify(q)}`);
      return u === ADMIN ? [report] : forbidden();
    },
    getReport: async (u, id) => {
      calls.push(`report ${u} ${id}`);
      return u === ADMIN ? { ...report, tables: { version: 1 }, narrative: "Quiet." } : forbidden();
    },
    listCosts: async (u, q) => {
      calls.push(`costs ${u} ${JSON.stringify(q)}`);
      return u === ADMIN ? [cost] : forbidden();
    },
    enterCost: async (u, b) => {
      calls.push(`enter ${u} ${JSON.stringify(b)}`);
      return u === ADMIN ? { id: ID } : forbidden();
    },
    correctCost: async (u, id, b) => {
      calls.push(`correct ${u} ${id} ${JSON.stringify(b)}`);
      return u === ADMIN ? { id: ID } : forbidden();
    },
  };
  app = createApp(loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent" }), createLogger("silent"), {
    tokenVerifier: verifier,
    identityStore: new FakeIdentityStore(),
    platformAdminService: svc,
  });
});

const base = "/v1/admin/company-ai";
const as = async (user: string, method: "get" | "post", path: string, body?: unknown) => {
  const r = request(app)
    [method](base + path)
    .set("Authorization", `Bearer ${await sign(user)}`);
  return body === undefined ? r : r.send(body as object);
};
const good = {
  month: "2026-12-01",
  category: "hosting",
  vendor: "Railway",
  amount_minor: 2500,
  currency: "USD",
  note: null,
};

describe("admin company AI routes", () => {
  it("every route needs a sign-in", async () => {
    for (const [m, p] of [
      ["get", "/me"],
      ["get", "/reports"],
      ["get", `/reports/${ID}`],
      ["get", "/costs"],
      ["post", "/costs"],
      ["post", `/costs/${ID}/correct`],
    ] as const) {
      expect((await request(app)[m](base + p)).status, p).toBe(401);
    }
  });
  it("me: the role of the signed-in person, or null", async () => {
    expect(adminMeSchema.parse((await as(ADMIN, "get", "/me")).body)).toEqual({ role: "finance" });
    expect(adminMeSchema.parse((await as(OTHER, "get", "/me")).body)).toEqual({ role: null });
  });
  it("reports: the person comes from the token, the query is checked and mapped, the answer is snake case", async () => {
    const r = await as(ADMIN, "get", "/reports?kind=ai_cost&limit=5");
    expect(r.status).toBe(200);
    expect(adminReportListSchema.parse(r.body).reports[0]).toMatchObject({
      id: ID,
      period_start: "2026-12-07",
      has_narrative: true,
    });
    expect(calls[0]).toBe(`reports ${ADMIN} {"kind":"ai_cost","limit":5,"before":null}`);
    for (const q of [
      "?limit=0",
      "?limit=101",
      "?kind=x",
      "?before=today",
      `?user_id=${OTHER}`,
      "?shop_id=x",
    ])
      expect((await as(ADMIN, "get", "/reports" + q)).status, q).toBe(422);
  });
  it("one report: figures and narrative; a refusal of the service is a 403 with no detail", async () => {
    const r = await as(ADMIN, "get", `/reports/${ID}`);
    expect(adminReportDetailSchema.parse(r.body)).toMatchObject({
      narrative: "Quiet.",
      tables: { version: 1 },
    });
    const no = await as(OTHER, "get", `/reports/${ID}`);
    expect(no.status).toBe(403);
    expect(JSON.stringify(no.body)).not.toMatch(/admin|finance|role/i);
  });
  it("costs: list with the month and include_old mapped; a month that is not a first day is 422", async () => {
    const r = await as(ADMIN, "get", "/costs?month=2026-12-01&include_old=true");
    expect(adminCostListSchema.parse(r.body).costs[0]).toMatchObject({
      amount_minor: 2500,
      entered_by: ADMIN,
      superseded_by: null,
    });
    expect(calls[0]).toBe(`costs ${ADMIN} {"month":"2026-12-01","includeOld":true}`);
    expect((await as(ADMIN, "get", "/costs?month=2026-12-02")).status).toBe(422);
    expect((await as(ADMIN, "get", "/costs?include_old=yes")).status).toBe(422);
    expect((await as(OTHER, "get", "/costs")).status).toBe(403);
  });
  it("enter: 201 with the new id; the service gets camel case and the person from the token", async () => {
    const r = await as(ADMIN, "post", "/costs", good);
    expect(r.status).toBe(201);
    expect(adminCreatedSchema.parse(r.body)).toEqual({ id: ID });
    expect(calls[0]).toBe(
      `enter ${ADMIN} {"month":"2026-12-01","category":"hosting","vendor":"Railway","amountMinor":2500,"currency":"USD","note":null}`,
    );
    expect((await as(OTHER, "post", "/costs", good)).status).toBe(403);
  });
  it("enter and correct refuse a bad value and any extra field, so a person or a shop can never be named in a body", async () => {
    const bad = [
      { ...good, month: "2026-12-15" },
      { ...good, category: "food" },
      { ...good, vendor: "" },
      { ...good, amount_minor: -1 },
      { ...good, amount_minor: 1.5 },
      { ...good, currency: "usd" },
      { ...good, entered_by: OTHER },
      { ...good, user_id: OTHER },
      { ...good, shop_id: OTHER },
      { ...good, amountMinor: 1 },
      {},
    ];
    for (const b of bad) {
      expect((await as(ADMIN, "post", "/costs", b)).status, JSON.stringify(b)).toBe(422);
      expect((await as(ADMIN, "post", `/costs/${ID}/correct`, b)).status, JSON.stringify(b)).toBe(
        422,
      );
    }
    expect(calls).toHaveLength(0);
  });
  it("correct: 201 with the new id, the old id from the path", async () => {
    const r = await as(ADMIN, "post", `/costs/${ID}/correct`, { ...good, amount_minor: 3000 });
    expect(r.status).toBe(201);
    expect(calls[0]).toContain(`correct ${ADMIN} ${ID} `);
    expect(calls[0]).toContain('"amountMinor":3000');
  });
  it("answers are never cached", async () => {
    expect((await as(ADMIN, "get", "/me")).headers["cache-control"]).toMatch(/no-store/);
  });
});
