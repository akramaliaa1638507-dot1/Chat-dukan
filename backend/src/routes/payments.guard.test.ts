import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 106: text checks over the payment routes. They fail when a route loses its permission or rate limit, reads the shop or the person from the
// request, reaches the database, names a status, a level or an amount, or when a customer's proof or the expiry becomes a merchant route.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const route = strip(readFileSync(new URL("./payments.ts", import.meta.url), "utf8"));
const app = strip(readFileSync(new URL("../app.ts", import.meta.url), "utf8"));
const server = strip(readFileSync(new URL("../server.ts", import.meta.url), "utf8"));
const shared = strip(
  readFileSync(new URL("../../../shared/src/payments/api.ts", import.meta.url), "utf8"),
);

describe("payment routes", () => {
  it("six routes, each with its permission and the shop rate limit", () => {
    expect((route.match(/router\.(get|post)\(/g) ?? []).length).toBe(6);
    expect((route.match(/requireShop\(identity, "payments\.read"\)/g) ?? []).length).toBe(2);
    expect((route.match(/requireShop\(identity, "payments\.review"\)/g) ?? []).length).toBe(4);
    expect((route.match(/limits\.shop,/g) ?? []).length).toBe(6);
  });
  it("the person is only the verified token and the shop only the membership", () => {
    expect(route).not.toMatch(/req\.params\["shop|req\.body\.(shop|user)|b\.(shop|user)_id/);
    expect(route).toContain("getShop(req).id");
    expect((route.match(/getAuth\(req\)\.userId/g) ?? []).length).toBe(6);
    // the only query the routes read goes through a strict schema
    expect((route.match(/req\.query/g) ?? []).length).toBe(1);
    expect(route).toContain("parse(listPaymentsQuerySchema, req.query)");
  });
  it("no SQL, no pool, no repo: only the payment service", () => {
    expect(route).not.toMatch(
      /\.query\(|inShopTx|inJobTx|inAgentTx|db\/pool|pgPaymentsRepo|\/repo\.js/,
    );
  });
  it("a customer's proof, the expiry and refunds are not merchant routes, and no route names a status, a level or an amount", () => {
    expect(route).not.toMatch(
      /recordProof|expireDue|applyGatewayEvent|\/proof|\/refund|\/expire|\/confirm"/,
    );
    expect(route).not.toMatch(
      /\bb\.(status|verification_level|level|amount_minor|currency|confirmed_by)\b/,
    );
  });
  it("every merchant action is sent as the merchant (the person from the token)", () => {
    expect(route).toContain('{ kind: "merchant", userId: getAuth(req).userId }');
    expect(route).not.toMatch(/kind: "system"|kind: "ai"/);
  });
  it("mounted in the signed-in router under the shop, with the service default that answers 503, and built with the real repo in the server", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/payments", paymentsRouter(store, deps.paymentsService ?? unavailablePaymentsService, deps.paymentGatewayService ?? unavailablePaymentGatewayService, limits));',
    );
    expect(app.indexOf('api.use("/shops/:shopId/payments"')).toBeGreaterThan(
      app.indexOf("api.use(enforceSecurity("),
    );
    expect(server).toContain(
      "paymentsService: createPaymentsService({ tx, repo: pgPaymentsRepo }),",
    );
  });
  it("requests are strict and carry no status, level, amount, currency, person or shop", () => {
    for (const name of [
      "openPaymentRequestSchema",
      "cancelPaymentRequestSchema",
      "createPaymentLinkRequestSchema",
      "listPaymentsQuerySchema",
    ])
      expect(shared).toMatch(new RegExp(`${name} = z\\.object\\([\\s\\S]*?\\.strict\\(\\)`));
    expect(
      (shared.match(/z\.literal\("(confirm|reject)"\)[\s\S]*?\.strict\(\)/g) ?? []).length,
    ).toBe(2);
    const req = shared.slice(
      shared.indexOf("export const openPaymentRequestSchema"),
      shared.indexOf("export const paymentSchema"),
    );
    expect(req).not.toMatch(
      /amount_minor|currency|verification_level|user_id|shop_id|confirmed_by|status:/,
    );
  });
  it("the answer holds no picture id, no key and no confirming person", () => {
    const out = shared.slice(shared.indexOf("export const paymentSchema"));
    expect(out).not.toMatch(/proof_media_id|idempotency_key|confirmed_by|integration_account_id/);
  });
});
