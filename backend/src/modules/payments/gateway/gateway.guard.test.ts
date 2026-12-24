import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 107: text checks over the gateway framework. They fail when a later edit lets the framework call the network itself, trust a webhook without asking
// the provider, move money with the merchant's rights, or leak the provider's words or the credentials.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (f: string): string => strip(readFileSync(new URL(f, import.meta.url), "utf8"));
const service = read("./service.ts");
const apply = service.slice(service.indexOf("applyGatewayEvent: async"));
const create = service.slice(
  service.indexOf("createLink: async"),
  service.indexOf("applyGatewayEvent: async"),
);
const files = readdirSync(new URL(".", import.meta.url)).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".test-support.ts"),
);

describe("gateway framework guards", () => {
  it("the framework never reaches the network itself: no fetch, no http, no sockets, no SDK", () => {
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const f of files)
      expect(read(`./${f}`), f).not.toMatch(
        /\bfetch\(|node:https?|node:net|node:tls|axios|undici|XMLHttpRequest|WebSocket/,
      );
  });
  it("a gateway event is applied as the system only, never with the merchant's rights", () => {
    expect(apply).toContain('const system: PaymentActorRef = { kind: "system" };');
    expect(apply).not.toMatch(/kind: "merchant"|inShopTx|actor: "merchant"/);
    expect(apply).toContain('actor: "system"');
  });
  it("money is confirmed only after OUR own call to the provider, compared with OUR payment", () => {
    expect(apply.indexOf("gateway.fetchPayment(")).toBeGreaterThan(-1);
    expect(apply.indexOf("gateway.fetchPayment(")).toBeLessThan(
      apply.indexOf("checkPaymentTransition("),
    );
    for (const part of [
      "facts.amountMinor === p.amountMinor",
      "facts.currency === p.currency",
      "facts.reference === p.id",
      "facts.externalPaymentId === ref.externalPaymentId",
    ])
      expect(apply, part).toContain(part);
    expect(apply).toContain('providerConfirmed: to !== "failed"');
    // the webhook body reaches this service only as a provider id, never as an amount or a state
    expect(service).toContain(
      "export interface GatewayEventRef { providerKey: string; externalPaymentId: string }",
    );
  });
  it("no network call runs inside a database transaction: the provider is asked between two transactions", () => {
    for (const [name, body] of [
      ["create", create],
      ["apply", apply],
    ] as const) {
      const calls = [...body.matchAll(/gateway\.(createLink|fetchPayment)\(/g)];
      expect(calls.length, name).toBe(1);
      const at = calls[0]?.index ?? 0;
      const before = body.slice(0, at);
      const opened = (before.match(/inTx\(/g) ?? []).length;
      const closed = (before.match(/\}\);\n/g) ?? []).length;
      expect(opened, name).toBeGreaterThanOrEqual(1);
      expect(closed, name).toBeGreaterThanOrEqual(1);
    }
    expect(service).toContain("withTimeout(() => gateway.createLink(");
    expect(service).toContain("withTimeout(() => gateway.fetchPayment(");
  });
  it("the provider's words and the credentials never reach a caller or the audit log", () => {
    expect(service).not.toMatch(/credentials\b[^;]*\b(writeAudit|HttpError)/);
    expect(service).not.toMatch(/catch \((err|e|error)\)[^}]*(message|toString|String\()/);
    expect((service.match(/throw gatewayError\(\)/g) ?? []).length).toBeGreaterThanOrEqual(3);
    const audits = [...service.matchAll(/writeAudit\(q, \{[\s\S]*?\}\);/g)].map((m) => m[0]);
    expect(audits.length).toBeGreaterThanOrEqual(2);
    for (const a of audits)
      expect(a).not.toMatch(/credentials|api_key|secret|linkUrl|payment_link/i);
  });
  it("a link is asked only for a pending link payment that has none; the link must be https and short", () => {
    expect(create).toContain('p.methodKey !== "gateway_link"');
    expect(create).toContain('p.status !== "pending"');
    expect(create).toContain("p.paymentLinkUrl !== null");
    expect(service).toContain('!url.startsWith("https://")');
    expect(service).toContain("const URL_MAX = 2000;");
  });
  it("the registry and the credential port name no provider", () => {
    for (const f of [
      "./port.ts",
      "./registry.ts",
      "./service.ts",
      "./webhook.ts",
      "./credentials.ts",
      "./adapters.ts",
    ])
      expect(read(f), f).not.toMatch(
        /safepay|payfast|xpay|jazzcash|easypaisa|stripe|paypal|raast/i,
      );
  });
});

describe("gateway webhooks and credentials (phase 108)", () => {
  const webhook = read("./webhook.ts");
  const credentials = read("./credentials.ts");
  const adapters = read("./adapters.ts");
  const server = strip(readFileSync(new URL("../../../server.ts", import.meta.url), "utf8"));
  const worker = strip(readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8"));
  it("the job takes only a pointer from the payload: no amount and no state of the body is read", () => {
    expect(webhook).toContain("gateway.paymentRefOf(ctx.payload)");
    expect(webhook).not.toMatch(/amount|currency|\.state\b|payload\./);
    expect(webhook).not.toMatch(/inTx|writeAudit|repo\./);
  });
  it("the job retries only what can get better (502, 409) and calls only the service that asks the provider", () => {
    expect(webhook).toContain("err.status === 502 || err.status === 409");
    expect(webhook).toContain("deps.service.applyGatewayEvent(");
    expect(webhook).toContain("PermanentJobError");
  });
  it("credentials are read as the system, only for a connected account of this provider, and never logged, audited or returned to a client", () => {
    expect(credentials).toContain('{ type: "system" }');
    expect(credentials).toContain(
      'account.providerType !== "gateway" || account.providerKey !== providerKey || account.status !== "connected"',
    );
    expect(credentials).not.toMatch(/logger|writeAudit|console\.|\.put\(|\.revoke\(/);
  });
  it("a gateway's webhook secret needs 16 characters and an unknown account gives none", () => {
    expect(credentials).toContain("secret.length >= MIN_WEBHOOK_SECRET_LENGTH");
    expect(credentials).toContain("if (credentials === null) return [];");
  });
  it("no gateway is registered yet: the shared registry is empty and nothing else registers one", () => {
    expect(adapters).toContain("export const paymentGateways = new GatewayRegistry();");
    expect(adapters).not.toMatch(/\.register\(/);
    expect(server).not.toMatch(/paymentGateways\.register\(/);
    expect(worker).not.toMatch(/paymentGateways\.register\(/);
  });
  it("the API and the worker use the same registry: webhook providers, signature secrets and job handlers", () => {
    expect(server).toContain("registerGatewayWebhooks(paymentGateways, webhookProviders);");
    expect(server).toContain(
      "gatewayWebhookSecrets(envWebhookSecrets(process.env), paymentGateways, gatewayCredentials)",
    );
    expect(server).toContain("registry: paymentGateways");
    expect(worker).toContain("...gatewayWebhookEntries(paymentGateways, paymentGatewayService),");
    expect(worker).toContain("registry: paymentGateways");
  });
});
