import { describe, expect, it } from "vitest";
import { ACCOUNT, NOW, SHOP, USER, makeFake, seedPayment } from "../fake-repo.test-support.js";
import type { PaymentRow } from "../repo.js";
import { HttpError } from "../../../problem.js";
import { makeFakeGateway } from "./fake-gateway.test-support.js";
import { GatewayRegistry, GatewayRegistryError } from "./registry.js";
import { createPaymentGatewayService } from "./service.js";

// Phase 107: the gateway service with an in-memory repo and a fake gateway. No real provider, no database.
const KEY = "fakepay";
function setup(opts: { registered?: boolean; timeoutMs?: number } = {}) {
  const f = makeFake();
  const g = makeFakeGateway(KEY);
  const registry = new GatewayRegistry();
  if (opts.registered !== false) registry.register(g.gateway);
  const s = createPaymentGatewayService({
    tx: f.tx,
    repo: f.repo,
    registry,
    credentials: g.credentials,
    now: () => NOW,
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
  });
  const link = (over = {}) =>
    seedPayment(f.state, {
      methodKey: "gateway_link",
      providerKey: KEY,
      integrationAccountId: ACCOUNT,
      expiresAt: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
      ...over,
    });
  return { f, g, s, link };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : "other";
  }
};
const merchant = { kind: "merchant", userId: USER } as const;
const system = { kind: "system" } as const;

describe("GatewayRegistry", () => {
  const hook = (key: string, scope: "app" | "account" = "account") => ({
    key,
    secretScope: scope,
    scheme: {
      kind: "hmac" as const,
      algorithm: "sha512" as const,
      signatureHeader: "x-sig",
      encoding: "hex" as const,
      signed: "body" as const,
    },
    peekAccount: () => null,
    parse: () => ({
      eventType: "x",
      dedupeKey: null,
      externalAccountId: null,
      occurredAt: null,
      payload: {},
    }),
  });
  const ok = (key: string) => ({
    key,
    webhook: hook(key),
    paymentRefOf: () => null,
    createLink: async () => ({
      externalPaymentId: "x",
      linkUrl: "https://x.test",
      expiresAt: null,
    }),
    fetchPayment: async () => ({
      externalPaymentId: "x",
      state: "pending" as const,
      amountMinor: 1,
      currency: "PKR",
      reference: null,
    }),
  });
  it("registers a well described gateway and refuses a bad key, a duplicate and a missing function", () => {
    const r = new GatewayRegistry().register(ok("alpha")).register(ok("beta_2"));
    expect(r.keys()).toEqual(["alpha", "beta_2"]);
    expect(r.get("alpha")?.key).toBe("alpha");
    expect(r.get("nope")).toBeUndefined();
    expect(() => r.register(ok("alpha"))).toThrow(GatewayRegistryError);
    for (const k of ["A", "a", "1abc", "has space", "x".repeat(33)])
      expect(() => new GatewayRegistry().register(ok(k)), k).toThrow(GatewayRegistryError);
    expect(() => new GatewayRegistry().register({ key: "gamma" } as never)).toThrow(
      GatewayRegistryError,
    );
    // the webhook of a gateway has the gateway's key and one secret per merchant account
    expect(() =>
      new GatewayRegistry().register({ ...ok("delta"), webhook: hook("other") }),
    ).toThrow(GatewayRegistryError);
    expect(() =>
      new GatewayRegistry().register({ ...ok("delta"), webhook: hook("delta", "app") }),
    ).toThrow(GatewayRegistryError);
    expect(() =>
      new GatewayRegistry().register({ ...ok("delta"), paymentRefOf: undefined as never }),
    ).toThrow(GatewayRegistryError);
  });
});

describe("createLink", () => {
  it("asks the merchant's gateway with OUR amount and reference, stores the link and the provider id, and writes one audit row", async () => {
    const { f, g, s, link } = setup();
    const p = link();
    const v = await s.createLink(merchant, SHOP, p.id, {});
    expect(v).toMatchObject({
      paymentLinkUrl: "https://pay.example.test/l/abc",
      status: "pending",
      version: 2,
    });
    expect(g.state.calls).toEqual([`create ${p.id} 5300 PKR`]);
    expect(g.state.seen[0]).toMatchObject({
      shopId: SHOP,
      integrationAccountId: ACCOUNT,
      providerKey: KEY,
    });
    expect(f.state.payments.get(p.id)).toMatchObject({ externalPaymentId: "ext-1", version: 2 });
    expect(f.state.audits).toEqual(["payment.link_created"]);
    expect(f.state.txKinds).toEqual(["shop", "shop"]);
  });
  it("a payment that has its link answers with it and never calls the provider again", async () => {
    const { g, s, link } = setup();
    const p = link();
    await s.createLink(merchant, SHOP, p.id, {});
    const again = await s.createLink(merchant, SHOP, p.id, {});
    expect(again.paymentLinkUrl).toBe("https://pay.example.test/l/abc");
    expect(g.state.calls).toHaveLength(1);
  });
  it("a provider clock that ends sooner is adopted; a longer one is not", async () => {
    const a = setup();
    const p = a.link();
    a.g.state.link = { ...a.g.state.link, expiresAt: new Date(NOW.getTime() + 10 * 60_000) };
    expect((await a.s.createLink(system, SHOP, p.id, {})).expiresAt).toBe(
      new Date(NOW.getTime() + 10 * 60_000).toISOString(),
    );
    const b = setup();
    const q = b.link();
    b.g.state.link = { ...b.g.state.link, expiresAt: new Date(NOW.getTime() + 5 * 3_600_000) };
    expect((await b.s.createLink(system, SHOP, q.id, {})).expiresAt).toBe(
      new Date(NOW.getTime() + 30 * 60_000).toISOString(),
    );
  });
  it("only a pending link payment gets a link; a stale version, an odd id and an unknown payment are refused before any call", async () => {
    const { g, s, link, f } = setup();
    const manual = seedPayment(f.state);
    const done = link({ status: "failed", statusReason: "expired" });
    const p = link();
    expect(await code(s.createLink(merchant, SHOP, manual.id, {}))).toBe("not_link_payment");
    expect(await code(s.createLink(merchant, SHOP, done.id, {}))).toBe("invalid_transition");
    expect(await code(s.createLink(merchant, SHOP, p.id, { expectedVersion: 9 }))).toBe(
      "version_conflict",
    );
    expect(await code(s.createLink(merchant, SHOP, "nope", {}))).toBe("payment_not_found");
    expect(
      await code(s.createLink(merchant, SHOP, "00000000-0000-4000-8000-00000000ffff", {})),
    ).toBe("payment_not_found");
    expect(await code(s.createLink(merchant, SHOP, p.id, { status: "confirmed" }))).toBe(
      "validation_error",
    );
    expect(g.state.calls).toEqual([]);
  });
  it("a gateway that is not connected, not on this server or not set is refused before any call", async () => {
    const a = setup();
    const p = a.link();
    a.g.credentials.connected = false;
    expect(await code(a.s.createLink(merchant, SHOP, p.id, {}))).toBe("gateway_not_connected");
    const b = setup({ registered: false });
    expect(await code(b.s.createLink(merchant, SHOP, b.link().id, {}))).toBe("gateway_unavailable");
    const c = setup();
    expect(
      await code(
        c.s.createLink(
          merchant,
          SHOP,
          c.link({ providerKey: null, integrationAccountId: null }).id,
          {},
        ),
      ),
    ).toBe("gateway_not_connected");
    for (const x of [a, b, c]) expect(x.g.state.calls).toEqual([]);
  });
  it("a provider failure is a 502 that does not repeat the provider's words, and the payment stays as it was", async () => {
    const { f, g, s, link } = setup();
    const p = link();
    g.state.failCreate = true;
    let message = "";
    try {
      await s.createLink(merchant, SHOP, p.id, {});
    } catch (e) {
      message = e instanceof HttpError ? `${e.code} ${e.title} ${e.message}` : String(e);
    }
    expect(message).toContain("gateway_error");
    expect(message).not.toContain("SECRET");
    expect(f.state.payments.get(p.id)).toMatchObject({ paymentLinkUrl: null, version: 1 });
    expect(f.state.audits).toEqual([]);
  });
  it("a provider that hangs is cut off after the timeout", async () => {
    const { g, s, link } = setup({ timeoutMs: 20 });
    const p = link();
    g.state.hang = true;
    expect(await code(s.createLink(merchant, SHOP, p.id, {}))).toBe("gateway_error");
  });
  it("an answer without a safe https link or without an id is refused", async () => {
    for (const bad of [
      { linkUrl: "http://pay.example.test/x" },
      { linkUrl: "javascript:alert(1)" },
      { linkUrl: "https://" + "a".repeat(2000) },
      { linkUrl: "" },
      { externalPaymentId: "" },
      { externalPaymentId: "x".repeat(201) },
    ]) {
      const { f, g, s, link } = setup();
      const p = link();
      g.state.link = { ...g.state.link, ...bad };
      expect(
        await code(s.createLink(merchant, SHOP, p.id, {})),
        JSON.stringify(bad).slice(0, 40),
      ).toBe("gateway_error");
      expect(f.state.payments.get(p.id)?.paymentLinkUrl).toBeNull();
    }
  });
  it("a payment that changed while the provider was asked is a conflict and gets no link", async () => {
    const { f, g, s, link } = setup();
    const p = link();
    const orig = g.gateway.createLink;
    g.gateway.createLink = async (a, i) => {
      const r = await orig(a, i);
      f.state.payments.set(p.id, { ...(f.state.payments.get(p.id) as PaymentRow), version: 2 });
      return r;
    };
    expect(await code(s.createLink(merchant, SHOP, p.id, {}))).toBe("version_conflict");
    expect(f.state.payments.get(p.id)?.paymentLinkUrl).toBeNull();
  });
});

describe("applyGatewayEvent", () => {
  const ref = { providerKey: KEY, externalPaymentId: "ext-1" };
  const linked = (h: ReturnType<typeof setup>, over = {}) =>
    h.link({
      externalPaymentId: "ext-1",
      paymentLinkUrl: "https://pay.example.test/l/abc",
      ...over,
    });
  it("paid: the provider is asked, the amount, currency and reference match, and the payment is confirmed by the system with level provider_confirmed", async () => {
    const h = setup();
    const p = linked(h);
    h.g.state.facts = {
      externalPaymentId: "ext-1",
      state: "paid",
      amountMinor: 5300,
      currency: "PKR",
      reference: p.id,
    };
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({ applied: true, status: "confirmed" });
    expect(h.f.state.payments.get(p.id)).toMatchObject({
      status: "confirmed",
      verificationLevel: "provider_confirmed",
      version: 2,
    });
    expect(h.g.state.calls).toEqual(["fetch ext-1"]);
    expect(h.f.state.audits).toEqual(["payment.gateway_confirmed"]);
    expect(h.f.state.txKinds).toEqual(["job", "job"]);
  });
  it("authorized then paid: first authorized (level provider_confirmed), a repeat changes nothing, then confirmed", async () => {
    const h = setup();
    const p = linked(h);
    h.g.state.facts = {
      externalPaymentId: "ext-1",
      state: "authorized",
      amountMinor: 5300,
      currency: "PKR",
      reference: null,
    };
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({ applied: true, status: "authorized" });
    expect(h.f.state.payments.get(p.id)).toMatchObject({
      status: "authorized",
      verificationLevel: "provider_confirmed",
    });
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({ applied: false, reason: "no_change" });
    h.g.state.facts = { ...h.g.state.facts, state: "paid" };
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({ applied: true, status: "confirmed" });
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({
      applied: false,
      reason: "already_settled",
    });
  });
  it("failed and expired end a live payment with a reason and keep its level; pending changes nothing", async () => {
    for (const [state, reason] of [
      ["failed", "gateway_failed"],
      ["expired", "gateway_expired"],
    ] as const) {
      const h = setup();
      const p = linked(h);
      h.g.state.facts = {
        externalPaymentId: "ext-1",
        state,
        amountMinor: null,
        currency: null,
        reference: null,
      };
      expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({ applied: true, status: "failed" });
      expect(h.f.state.payments.get(p.id)).toMatchObject({
        status: "failed",
        statusReason: reason,
        verificationLevel: "none",
      });
    }
    const h = setup();
    const p = linked(h);
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({ applied: false, reason: "no_change" });
    expect(h.f.state.payments.get(p.id)?.status).toBe("pending");
  });
  it("a provider answer that does not match OUR payment confirms nothing: other amount, other currency, other reference, other id, no amount", async () => {
    const base = {
      externalPaymentId: "ext-1",
      state: "paid" as const,
      amountMinor: 5300,
      currency: "PKR",
      reference: null as string | null,
    };
    for (const change of [
      { amountMinor: 5299 },
      { amountMinor: null },
      { currency: "USD" },
      { currency: null },
      { reference: "someone-else" },
      { externalPaymentId: "ext-2" },
    ]) {
      const h = setup();
      const p = linked(h);
      h.g.state.facts = { ...base, ...change };
      expect(await h.s.applyGatewayEvent(SHOP, ref), JSON.stringify(change)).toEqual({
        applied: false,
        reason: "mismatch",
      });
      expect(h.f.state.payments.get(p.id)).toMatchObject({ status: "pending", version: 1 });
      expect(h.f.state.audits).toEqual(["payment.gateway_mismatch"]);
    }
  });
  it("money that arrives on a payment that already failed or was cancelled moves nothing and is written to the audit log for the merchant", async () => {
    for (const status of ["failed", "cancelled"] as const) {
      const h = setup();
      const p = linked(h, { status, statusReason: "expired" });
      h.g.state.facts = {
        externalPaymentId: "ext-1",
        state: "paid",
        amountMinor: 5300,
        currency: "PKR",
        reference: p.id,
      };
      expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({
        applied: false,
        reason: "late_payment",
      });
      expect(h.f.state.payments.get(p.id)?.status).toBe(status);
      expect(h.f.state.audits).toEqual(["payment.late_payment"]);
    }
    const h = setup();
    linked(h, { status: "failed", statusReason: "expired" });
    h.g.state.facts = {
      externalPaymentId: "ext-1",
      state: "failed",
      amountMinor: null,
      currency: null,
      reference: null,
    };
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({ applied: false, reason: "no_change" });
  });
  it("an unknown provider id, a manual payment, a payment that is not connected or a gateway that is not on this server: no call, no change", async () => {
    const h = setup();
    expect(
      await h.s.applyGatewayEvent(SHOP, { providerKey: KEY, externalPaymentId: "nope" }),
    ).toEqual({ applied: false, reason: "unknown_payment" });
    seedPayment(h.f.state, { externalPaymentId: "ext-9", providerKey: KEY });
    expect(
      await h.s.applyGatewayEvent(SHOP, { providerKey: KEY, externalPaymentId: "ext-9" }),
    ).toEqual({ applied: false, reason: "unknown_payment" });
    linked(h);
    h.g.credentials.connected = false;
    expect(await h.s.applyGatewayEvent(SHOP, ref)).toEqual({
      applied: false,
      reason: "not_connected",
    });
    const u = setup({ registered: false });
    linked(u);
    expect(await u.s.applyGatewayEvent(SHOP, ref)).toEqual({
      applied: false,
      reason: "gateway_unavailable",
    });
    expect(h.g.state.calls).toEqual([]);
    expect(u.g.state.calls).toEqual([]);
  });
  it("a provider that cannot be asked is a 502 so the inbox retries; nothing changes", async () => {
    const h = setup();
    const p = linked(h);
    h.g.state.failFetch = true;
    expect(await code(h.s.applyGatewayEvent(SHOP, ref))).toBe("gateway_error");
    expect(h.f.state.payments.get(p.id)).toMatchObject({ status: "pending", version: 1 });
  });
  it("a payment that changed while the provider was asked is a conflict (the retry decides again)", async () => {
    const h = setup();
    const p = linked(h);
    h.g.state.facts = {
      externalPaymentId: "ext-1",
      state: "paid",
      amountMinor: 5300,
      currency: "PKR",
      reference: p.id,
    };
    const orig = h.g.gateway.fetchPayment;
    h.g.gateway.fetchPayment = async (a, i) => {
      const r = await orig(a, i);
      h.f.state.payments.set(p.id, {
        ...(h.f.state.payments.get(p.id) as PaymentRow),
        version: 2,
        status: "cancelled",
        statusReason: "x",
      });
      return r;
    };
    expect(await code(h.s.applyGatewayEvent(SHOP, ref))).toBe("version_conflict");
    expect(h.f.state.payments.get(p.id)?.status).toBe("cancelled");
  });
});
