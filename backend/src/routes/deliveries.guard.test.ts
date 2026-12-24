import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 118: text checks over the delivery routes and their API contract. They fail when a route loses its permission or rate limit, reads the shop or the person
// from the request, reaches the database, names a status, a currency or a person, offers the AI, the system or a courier a route, or is not wired.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const routes = strip(readFileSync(new URL("./deliveries.ts", import.meta.url), "utf8"));
const app = strip(readFileSync(new URL("../app.ts", import.meta.url), "utf8"));
const server = strip(readFileSync(new URL("../server.ts", import.meta.url), "utf8"));
const api = strip(
  readFileSync(new URL("../../../shared/src/deliveries/api.ts", import.meta.url), "utf8"),
);
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe("delivery routes", () => {
  it("thirteen routes, each with the shop rate limit and ONE permission: six need delivery.assign, two reads need delivery.read, five rider steps need delivery.update", () => {
    expect(count(routes, /router\.(get|post)\(/g)).toBe(13);
    expect(count(routes, /limits\.shop,/g)).toBe(13);
    expect(count(routes, /requireShop\(identity, "delivery\.assign"\)/g)).toBe(6);
    expect(count(routes, /requireShop\(identity, "delivery\.read"\)/g)).toBe(2);
    expect(count(routes, /requireShop\(identity, "delivery\.update"\)/g)).toBe(5);
    expect(routes).not.toMatch(/requireAny|\.\.\.readers|\.\.\.movers/);
  });
  it("the merchant only routes are open, history, assign, return, cancel and settle", () => {
    for (const p of [
      'router.post("/", requireShop(identity, "delivery.assign")',
      'router.get("/:deliveryId/history", requireShop(identity, "delivery.assign")',
      'router.post("/:deliveryId/assign", requireShop',
      'router.post("/:deliveryId/return", requireShop',
      'router.post("/:deliveryId/cancel", requireShop',
      'router.post("/:deliveryId/settle", requireShop',
    ]) {
      expect(routes, p).toContain(p);
    }
  });
  it("the person is only the verified token and the shop only the membership", () => {
    expect(routes).not.toMatch(/req\.params\["shop|req\.body\.(shop|user)|b\.(shop|user)_id/);
    expect(routes).toContain("userId: getAuth(req).userId, shopId: getShop(req).id");
    expect(count(routes, /req\.query/g)).toBe(1);
    expect(routes).toContain("parse(listDeliveriesQuerySchema, req.query)");
  });
  it("no SQL, no pool, no repo: only the delivery service", () => {
    expect(routes).not.toMatch(
      /\.query\(|inShopTx|inJobTx|inAgentTx|db\/pool|pgDeliveriesRepo|\/repo\.js/,
    );
  });
  it("the AI, the system and a courier have no route, and no route names a status, a currency, a cash due or a time", () => {
    expect(routes).not.toMatch(
      /kind: "system"|kind: "ai"|courierReport|b\.(status|currency|cod_amount_minor|requested_by|cod_settled_at|attempts|tracking_number)\b/,
    );
    expect(routes).toContain('{ kind: "merchant", userId: getAuth(req).userId }');
  });
  it("the contract is strict, snake case, and its requests have no status, currency, shop or person of the caller", () => {
    expect(count(api, /\.strict\(\)/g)).toBeGreaterThanOrEqual(8);
    const requests = api.split("export const listDeliveriesQuerySchema")[0] ?? "";
    expect(requests).not.toMatch(
      /\b(status|currency|cod_amount_minor|shop_id|user_id|requested_by|cod_settled_at|attempts)\b/,
    );
    expect(requests).toContain("assignee_user_id");
  });
  it("is mounted behind sign-in with the service, and wired in the server", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/deliveries", deliveriesRouter(store, deps.deliveriesService ?? unavailableDeliveriesService, limits));',
    );
    expect(server).toContain(
      "deliveriesService: createDeliveriesService({ tx, repo: pgDeliveriesRepo, outbox: inboundOutbox, courierKnown:",
    );
  });
});
