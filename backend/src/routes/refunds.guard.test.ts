import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 114: text checks over the refund and return routes and their API contract. They fail when a route loses its permission or rate limit, reads the shop or
// the person from the request, reaches the database, names a status, a mode, a currency or an order, offers the AI a route, or is not mounted behind sign-in.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const refunds = strip(readFileSync(new URL("./refunds.ts", import.meta.url), "utf8"));
const returns = strip(readFileSync(new URL("./returns.ts", import.meta.url), "utf8"));
const app = strip(readFileSync(new URL("../app.ts", import.meta.url), "utf8"));
const server = strip(readFileSync(new URL("../server.ts", import.meta.url), "utf8"));
const worker = strip(readFileSync(new URL("../worker.ts", import.meta.url), "utf8"));
const sharedRefunds = strip(
  readFileSync(new URL("../../../shared/src/refunds/api.ts", import.meta.url), "utf8"),
);
const sharedReturns = strip(
  readFileSync(new URL("../../../shared/src/returns/api.ts", import.meta.url), "utf8"),
);
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe("refund routes", () => {
  it("seven routes: reading needs payments.read, every change needs refunds.approve, each with the shop rate limit", () => {
    expect(count(refunds, /router\.(get|post)\(/g)).toBe(7);
    expect(count(refunds, /requireShop\(identity, "payments\.read"\)/g)).toBe(2);
    expect(count(refunds, /requireShop\(identity, "refunds\.approve"\)/g)).toBe(5);
    expect(count(refunds, /limits\.shop,/g)).toBe(7);
  });
  it("the person is only the verified token and the shop only the membership", () => {
    expect(refunds).not.toMatch(/req\.params\["shop|req\.body\.(shop|user)|b\.(shop|user)_id/);
    expect(count(refunds, /getShop\(req\)\.id/g)).toBeGreaterThanOrEqual(7);
    // the person: six routes read it inline, `open` and `fail` through the `merchant(req)` helper, which reads it from the token too
    expect(count(refunds, /getAuth\(req\)\.userId/g)).toBeGreaterThanOrEqual(7);
    expect(refunds).toContain('{ kind: "merchant" as const, userId: getAuth(req).userId }');
    expect(count(refunds, /req\.query/g)).toBe(1);
    expect(refunds).toContain("parse(listRefundsQuerySchema, req.query)");
  });
  it("no SQL, no pool, no repo: only the refund service", () => {
    expect(refunds).not.toMatch(
      /\.query\(|inShopTx|inJobTx|inAgentTx|db\/pool|pgRefundsRepo|\/repo\.js/,
    );
  });
  it("the AI and the system have no route, and no route names a status, a mode, a currency or an order", () => {
    expect(refunds).not.toMatch(/kind: "system"|kind: "ai"|openForCancelledOrder/);
    expect(refunds).not.toMatch(
      /\bb\.(status|mode|currency|order_id|requested_by|decided_by|requested_by_type)\b/,
    );
    expect(refunds).toContain('{ kind: "merchant" as const, userId: getAuth(req).userId }');
  });
  it("a provider id and a time are not accepted from the caller", () => {
    const reqs = sharedRefunds.slice(
      sharedRefunds.indexOf("export const openRefundRequestSchema"),
      sharedRefunds.indexOf("export const listRefundsQuerySchema"),
    );
    expect(sharedRefunds).not.toMatch(/external_refund_id|decided_by|requested_by_type/);
    expect(reqs).not.toMatch(/completed_at|decided_at/);
    // the open request names a payment (order, currency and mode come from it); no request carries these
    expect(reqs).not.toMatch(/\bcurrency\b|\bmode\b|\bstatus:|order_id|user_id|shop_id/);
    expect(count(reqs, /\.strict\(\)/g)).toBeGreaterThanOrEqual(5);
  });
  it("mounted behind sign-in under the shop, with the service default that answers 503, and built with the real repo in the server", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/refunds", refundsRouter(store, deps.refundsService ?? unavailableRefundsService, limits));',
    );
    expect(app.indexOf('api.use("/shops/:shopId/refunds"')).toBeGreaterThan(
      app.indexOf("api.use(enforceSecurity("),
    );
    expect(server).toContain("refundsService: createRefundsService({ tx, repo: pgRefundsRepo }),");
  });
  it("the worker runs the payment handler and then the refund handler for `order.cancelled`", () => {
    expect(worker).toContain("combineOutboxHandlers(e.handler, createOrderCancelledRefundHandler(");
    expect(worker).toContain("e.eventType === ORDER_CANCELLED_EVENT");
  });
});

describe("return routes", () => {
  it("seven routes: reading needs orders.read, every change needs refunds.approve, each with the shop rate limit", () => {
    expect(count(returns, /router\.(get|post)\(/g)).toBe(7);
    expect(count(returns, /requireShop\(identity, "orders\.read"\)/g)).toBe(2);
    expect(count(returns, /requireShop\(identity, "refunds\.approve"\)/g)).toBe(5);
    expect(count(returns, /limits\.shop,/g)).toBe(7);
  });
  it("the person is only the verified token and the shop only the membership; no SQL", () => {
    expect(returns).not.toMatch(/req\.params\["shop|req\.body\.(shop|user)|b\.(shop|user)_id/);
    expect(count(returns, /getShop\(req\)\.id/g)).toBe(7);
    expect(count(returns, /getAuth\(req\)\.userId/g)).toBeGreaterThanOrEqual(6);
    expect(returns).toContain('{ kind: "merchant" as const, userId: getAuth(req).userId }');
    expect(count(returns, /req\.query/g)).toBe(1);
    expect(returns).not.toMatch(
      /\.query\(|inShopTx|inJobTx|inAgentTx|db\/pool|pgReturnsRepo|\/repo\.js/,
    );
  });
  it("the AI and the system have no route; no route names a status or a time; closing touches neither money nor stock", () => {
    expect(returns).not.toMatch(/kind: "system"|kind: "ai"|closeStale/);
    expect(returns).not.toMatch(/\bb\.(status|decided_at|received_at|closed_at|requested_by)\b/);
    expect(returns.replace(/"refunds\.approve"/g, "")).not.toMatch(/refund|inventory|stock/i);
    const reqs = sharedReturns.slice(
      sharedReturns.indexOf("export const openReturnRequestSchema"),
      sharedReturns.indexOf("export const returnSchema"),
    );
    expect(reqs).not.toMatch(/\bstatus:|decided_at|received_at|closed_at|user_id|shop_id/);
    expect(count(reqs, /\.strict\(\)/g)).toBeGreaterThanOrEqual(6);
  });
  it("mounted behind sign-in under the shop, and built with the real repo in the server", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/returns", returnsRouter(store, deps.returnsService ?? unavailableReturnsService, limits));',
    );
    expect(app.indexOf('api.use("/shops/:shopId/returns"')).toBeGreaterThan(
      app.indexOf("api.use(enforceSecurity("),
    );
    expect(server).toContain("returnsService: createReturnsService({ tx, repo: pgReturnsRepo }),");
  });
});
