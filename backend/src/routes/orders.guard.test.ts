import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 102: text checks over the order routes. They fail when a route loses its permission or rate limit, reads the shop or the person from the
// request, reaches the database, or when the customer's own confirmation becomes a merchant route.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const route = strip(readFileSync(new URL("./orders.ts", import.meta.url), "utf8"));
const app = strip(readFileSync(new URL("../app.ts", import.meta.url), "utf8"));
const shared = strip(
  readFileSync(new URL("../../../shared/src/orders/api.ts", import.meta.url), "utf8"),
);

describe("order routes", () => {
  it("five routes, each with its permission and the shop rate limit", () => {
    expect((route.match(/router\.(get|post)\(/g) ?? []).length).toBe(5);
    for (const perm of ["orders.create", "orders.read", "orders.approve", "orders.cancel"])
      expect(route).toContain(`requireShop(identity, "${perm}")`);
    expect((route.match(/limits\.shop,/g) ?? []).length).toBe(5);
    expect((route.match(/requireShop\(identity, "orders\.create"\)/g) ?? []).length).toBe(2);
  });
  it("the person is only the verified token and the shop only the membership", () => {
    expect((route.match(/getAuth\(req\)\.userId/g) ?? []).length).toBe(5);
    expect(route).not.toMatch(
      /req\.params\["shop|req\.body\.(shop|user)|b\.(shop|user)_id|req\.query/,
    );
    expect(route).toContain("getShop(req).id");
  });
  it("no SQL, no pool, no stock, no outbox: only the two services", () => {
    expect(route).not.toMatch(
      /\.query\(|inShopTx|inJobTx|db\/pool|StockOps|Outbox|\.reserve\(|\.release\(/,
    );
  });
  it("the customer's confirmation is not a route here, and no route changes a status by itself", () => {
    expect(route).not.toMatch(/\.confirm\(/);
    expect(route).not.toMatch(/\/confirm"/);
    expect(route).not.toMatch(/status:\s*b\./);
  });
  it("mounted in the signed-in router under the shop, with the service default that answers 503", () => {
    expect(app).toContain(
      'api.use("/shops/:shopId/orders", ordersRouter(store, deps.ordersService ?? unavailableOrdersService, deps.orderAcceptanceService ?? unavailableOrderAcceptanceService, limits));',
    );
    expect(app.indexOf('api.use("/shops/:shopId/orders"')).toBeGreaterThan(
      app.indexOf("api.use(enforceSecurity("),
    );
  });
  it("requests are strict and carry no price, total, status, person or shop", () => {
    for (const name of [
      "createOrderRequestSchema",
      "orderVersionRequestSchema",
      "cancelOrderRequestSchema",
    ])
      expect(shared).toMatch(new RegExp(`${name} = z\\.object\\([\\s\\S]*?\\.strict\\(\\)`));
    const req = shared.slice(0, shared.indexOf("export const orderItemSchema"));
    expect(req).not.toMatch(
      /unit_price|total_minor|subtotal|status|placed_by|user_id|shop_id|approved/,
    );
  });
});
