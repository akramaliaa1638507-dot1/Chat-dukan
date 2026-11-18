import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import {
  FakeCredentials,
  FakeGraph,
  FakeWhatsAppAccounts,
} from "../../test-support/fake-whatsapp-connection.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { GraphError } from "./graph.js";
import { createWhatsAppConnectionService } from "./service.js";
import type { SignupSettings, WhatsAppConnectionService } from "./service.js";

const USER = "11111111-1111-4111-8111-111111111111";
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SIGNUP: SignupSettings = { appId: "12345678", configId: "87654321", graphVersion: "v99.0" };
const BODY = { code: "code-1", waba_id: "777", phone_number_id: "5550001" };

let env: FakePrivacyEnv;
let accounts: FakeWhatsAppAccounts;
let graph: FakeGraph;
let creds: FakeCredentials;
let svc: WhatsAppConnectionService;

const make = (o: { signup?: SignupSettings | null; credentials?: boolean; graph?: boolean } = {}) =>
  createWhatsAppConnectionService({
    tx: env.tx,
    repo: accounts,
    graph: o.graph === false ? null : graph,
    credentials: o.credentials === false ? null : creds,
    signup: o.signup === undefined ? SIGNUP : o.signup,
  });

async function rejection(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("expected a rejection");
}

beforeEach(() => {
  env = new FakePrivacyEnv();
  accounts = new FakeWhatsAppAccounts(env);
  graph = new FakeGraph();
  creds = new FakeCredentials();
  svc = make();
});

describe("state", () => {
  it("offers the sign-up values only when the server is fully set up", async () => {
    expect(await svc.state(USER, { id: SHOP_A })).toEqual({
      configured: true,
      signup: { app_id: "12345678", config_id: "87654321", graph_version: "v99.0" },
      accounts: [],
    });
    expect((await make({ signup: null }).state(USER, { id: SHOP_A })).configured).toBe(false);
    const noKeys = await make({ credentials: false }).state(USER, { id: SHOP_A });
    expect(noKeys).toMatchObject({ configured: false, signup: null });
  });

  it("lists only this shop's accounts, with the number and name Meta gave", async () => {
    accounts.seed(SHOP_B, "9990001");
    await svc.connect(USER, { id: SHOP_A }, BODY);
    const s = await svc.state(USER, { id: SHOP_A });
    expect(s.accounts).toHaveLength(1);
    expect(s.accounts[0]).toMatchObject({
      status: "connected",
      phone: "+92 300 1234567",
      name: "Alpha Store",
      last_error: null,
    });
  });
});

describe("connect", () => {
  it("checks the number with the token, stores the account and the encrypted token, subscribes, and ends connected", async () => {
    const out = await svc.connect(USER, { id: SHOP_A }, BODY, "req-1");
    expect(graph.calls).toEqual([
      "exchange:code-1",
      `phones:${graph.token}:777`,
      `subscribe:${graph.token}:777`,
    ]);
    expect(out.accounts).toHaveLength(1);
    expect(out.accounts[0]?.status).toBe("connected");
    expect(creds.puts).toEqual([
      {
        shopId: SHOP_A,
        accountId: out.accounts[0]?.id,
        secret: graph.token,
        actor: { type: "user", id: USER },
      },
    ]);
    expect(env.audits.map((a) => a.action)).toEqual([
      "whatsapp.connect_started",
      "whatsapp.connect",
    ]);
    expect(accounts.rows[0]?.capabilities).toMatchObject({
      waba_id: "777",
      display_phone_number: "+92 300 1234567",
    });
  });

  it("never returns or audits the token", async () => {
    const out = await svc.connect(USER, { id: SHOP_A }, BODY);
    expect(JSON.stringify(out)).not.toContain(graph.token);
    expect(JSON.stringify(env.audits)).not.toContain(graph.token);
    expect(JSON.stringify(accounts.rows)).not.toContain(graph.token);
  });

  it("refuses a number that the token does not reach, and stores nothing", async () => {
    const e = await rejection(
      svc.connect(USER, { id: SHOP_A }, { ...BODY, phone_number_id: "5559999" }),
    );
    expect([e.status, e.code]).toEqual([422, "whatsapp_number_not_found"]);
    expect(accounts.rows).toHaveLength(0);
    expect(creds.puts).toHaveLength(0);
    expect(graph.calls.some((c) => c.startsWith("subscribe"))).toBe(false);
  });

  it("maps a refusal by Meta to 422 and a failure to reach Meta to 502, and stores nothing", async () => {
    graph.failExchange = new GraphError("rejected", 400);
    expect([
      (await rejection(svc.connect(USER, { id: SHOP_A }, BODY))).status,
      (await rejection(svc.connect(USER, { id: SHOP_A }, BODY))).code,
    ]).toEqual([422, "whatsapp_rejected"]);
    graph.failExchange = null;
    graph.failPhones = new GraphError("unavailable", 503);
    const e = await rejection(svc.connect(USER, { id: SHOP_A }, BODY));
    expect([e.status, e.code]).toEqual([502, "whatsapp_unavailable"]);
    expect(accounts.rows).toHaveLength(0);
    expect(creds.puts).toHaveLength(0);
  });

  it("a number that another shop has is refused (409) before any token is stored", async () => {
    accounts.seed(SHOP_B, "5550001");
    const e = await rejection(svc.connect(USER, { id: SHOP_A }, BODY));
    expect([e.status, e.code]).toEqual([409, "whatsapp_number_taken"]);
    expect(creds.puts).toHaveLength(0);
    expect(env.audits).toHaveLength(0);
  });

  it("a number that another shop turned off can be taken", async () => {
    accounts.seed(SHOP_B, "5550001", "disabled");
    expect((await svc.connect(USER, { id: SHOP_A }, BODY)).accounts[0]?.status).toBe("connected");
  });

  it("if subscribing fails the account is in error with a short code, and pressing connect again repairs the SAME row", async () => {
    graph.failSubscribe = new GraphError("unavailable", 500);
    const e = await rejection(svc.connect(USER, { id: SHOP_A }, BODY));
    expect(e.code).toBe("whatsapp_unavailable");
    expect((await svc.state(USER, { id: SHOP_A })).accounts).toMatchObject([
      { status: "error", last_error: "subscribe_failed" },
    ]);
    const firstId = accounts.rows[0]?.id;

    graph.failSubscribe = null;
    const again = await svc.connect(USER, { id: SHOP_A }, BODY);
    expect(again.accounts).toHaveLength(1);
    expect(again.accounts[0]).toMatchObject({ id: firstId, status: "connected", last_error: null });
  });

  it("answers 503 and calls nothing when the server is not set up", async () => {
    for (const s of [
      make({ signup: null }),
      make({ credentials: false }),
      make({ graph: false }),
    ]) {
      const e = await rejection(s.connect(USER, { id: SHOP_A }, BODY));
      expect([e.status, e.code]).toEqual([503, "whatsapp_not_configured"]);
    }
    expect(graph.calls).toHaveLength(0);
  });
});
