import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PermanentJobError, RetryLaterError } from "../../../jobs/errors.js";
import type { WebhookJobContext } from "../../../jobs/registry.js";
import { HttpError } from "../../../problem.js";
import { WebhookRegistry } from "../../../webhooks/registry.js";
import { verifyWebhook } from "../../../webhooks/signature.js";
import { ACCOUNT, SHOP } from "../fake-repo.test-support.js";
import { makeFakeGateway } from "./fake-gateway.test-support.js";
import { GatewayRegistry } from "./registry.js";
import type { GatewayEventResult } from "./service.js";
import {
  createGatewayWebhookHandler,
  gatewayWebhookEntries,
  registerGatewayWebhooks,
} from "./webhook.js";

// Phase 108: the job that turns an accepted gateway webhook into a payment change, with a fake service and a fake gateway.
const KEY = "fakepay";
function setup(
  answer: (
    shopId: string,
    ref: { providerKey: string; externalPaymentId: string },
  ) => Promise<GatewayEventResult> = async () => ({ applied: true, status: "confirmed" }),
) {
  const g = makeFakeGateway(KEY);
  const gateways = new GatewayRegistry().register(g.gateway);
  const calls: string[] = [];
  const warnings: unknown[] = [];
  const service = {
    applyGatewayEvent: async (
      shopId: string,
      ref: { providerKey: string; externalPaymentId: string },
      requestId?: string,
    ) => {
      calls.push(`${shopId} ${ref.providerKey} ${ref.externalPaymentId} ${requestId}`);
      return answer(shopId, ref);
    },
  };
  const handler = createGatewayWebhookHandler({ gateways, service });
  const ctx = (payload: unknown, providerKey = KEY): WebhookJobContext => ({
    shopId: SHOP,
    event: { id: "evt-row-1", providerKey, eventType: "payment.succeeded", attempts: 1 },
    payload,
    inTx: async () => {
      throw new Error("the handler does not open a transaction itself");
    },
    outbox: {
      enqueue: async () => {
        throw new Error("no outbox use");
      },
    } as never,
    signal: new AbortController().signal,
    logger: {
      warn: (o: unknown) => warnings.push(o),
      info: () => undefined,
      error: () => undefined,
      debug: () => undefined,
    } as never,
  });
  return { g, gateways, calls, warnings, service, handler, ctx };
}

describe("gateway webhook job", () => {
  it("takes only the provider's payment id from the payload and asks the service for the shop of the event", async () => {
    const t = setup();
    await t.handler(t.ctx({ payment: "ext-1", amount: 1, state: "paid", status: "confirmed" }));
    expect(t.calls).toEqual([`${SHOP} ${KEY} ext-1 evt-row-1`]);
  });
  it("an event that is not about one payment is done without a call", async () => {
    const t = setup();
    for (const p of [{}, { payment: "" }, { payment: 5 }, null, "x", []]) await t.handler(t.ctx(p));
    expect(t.calls).toEqual([]);
  });
  it("a provider without a gateway, or a reference that cannot be used, is permanent: it can never work", async () => {
    const t = setup();
    await expect(t.handler(t.ctx({ payment: "ext-1" }, "other"))).rejects.toBeInstanceOf(
      PermanentJobError,
    );
    await expect(t.handler(t.ctx({ payment: "x".repeat(201) }))).rejects.toBeInstanceOf(
      PermanentJobError,
    );
    expect(t.calls).toEqual([]);
  });
  it("a provider that cannot be asked (502) and a payment that changed meanwhile (409) are tried again later; other errors pass through", async () => {
    for (const [status, code] of [
      [502, "gateway_error"],
      [409, "version_conflict"],
    ] as const) {
      const t = setup(async () => {
        throw new HttpError(status, code, "x");
      });
      await expect(t.handler(t.ctx({ payment: "ext-1" }))).rejects.toBeInstanceOf(RetryLaterError);
    }
    const t = setup(async () => {
      throw new HttpError(500, "boom", "x");
    });
    await expect(t.handler(t.ctx({ payment: "ext-1" }))).rejects.toBeInstanceOf(HttpError);
    const u = setup(async () => {
      throw new Error("db down");
    });
    await expect(u.handler(u.ctx({ payment: "ext-1" }))).rejects.toThrow("db down");
  });
  it("every finished answer completes the event; a mismatch or a late payment also warns, without amounts or ids", async () => {
    for (const reason of [
      "unknown_payment",
      "already_settled",
      "not_connected",
      "gateway_unavailable",
      "no_change",
    ] as const) {
      const t = setup(async () => ({ applied: false, reason }));
      await t.handler(t.ctx({ payment: "ext-1" }));
      expect(t.warnings).toEqual([]);
    }
    for (const reason of ["mismatch", "late_payment"] as const) {
      const t = setup(async () => ({ applied: false, reason }));
      await t.handler(t.ctx({ payment: "ext-1" }));
      expect(t.warnings).toEqual([{ reason, provider: KEY }]);
    }
  });
  it("one handler entry per registered gateway, with the key of its webhook provider", () => {
    const t = setup();
    expect(gatewayWebhookEntries(t.gateways, t.service).map((e) => e.providerKey)).toEqual([KEY]);
    expect(gatewayWebhookEntries(new GatewayRegistry(), t.service)).toEqual([]);
  });
  it("the webhook provider of a gateway goes into the webhook registry, and a body signed with the merchant's secret passes the framework's own check", () => {
    const t = setup();
    const webhooks = new WebhookRegistry();
    registerGatewayWebhooks(t.gateways, webhooks);
    expect(webhooks.keys()).toEqual([KEY]);
    const body = Buffer.from(
      JSON.stringify({ id: "e1", type: "payment.succeeded", account: ACCOUNT, payment: "ext-1" }),
    );
    const secret = Buffer.from("a-merchant-webhook-secret-1234567890", "utf8");
    const sig = createHmac("sha512", secret).update(body).digest("hex");
    const p = webhooks.get(KEY)!;
    expect(
      verifyWebhook(p.scheme, [secret], body, { "x-fake-signature": sig }, Date.now()).ok,
    ).toBe(true);
    expect(
      verifyWebhook(
        p.scheme,
        [Buffer.from("another-secret-another-secret")],
        body,
        { "x-fake-signature": sig },
        Date.now(),
      ).ok,
    ).toBe(false);
    expect(p.peekAccount?.(body, {})).toBe(ACCOUNT);
    expect(t.g.gateway.paymentRefOf(p.parse(body, {}).payload)).toBe("ext-1");
  });
});
