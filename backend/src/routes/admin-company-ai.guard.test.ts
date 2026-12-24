import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 97: text checks over the admin route and its wiring. They fail when a route reads a person or a shop from the request, reaches the database
// or the identity store directly, is mounted outside the signed-in router, or loses its rate limit.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const route = strip(readFileSync(new URL("./admin-company-ai.ts", import.meta.url), "utf8"));
const app = strip(readFileSync(new URL("../app.ts", import.meta.url), "utf8"));

describe("admin company AI route", () => {
  it("the person is only getAuth(req).userId; the route never reads one from the URL, the query or the body", () => {
    expect((route.match(/getAuth\(req\)\.userId/g) ?? []).length).toBe(6);
    expect(route).not.toMatch(
      /req\.params\["(user|shop)|req\.query\.user|body\.user|entered_by:\s*b\.|shopId|requireShop|IdentityStore/,
    );
  });
  it("it talks to the service only: no SQL, no pool, no transaction", () => {
    expect(route).not.toMatch(/\.query\(|inUserTx|inJobTx|db\/pool|private\./);
  });
  it("every route has the rate limit, and there are exactly six", () => {
    expect((route.match(/router\.(get|post)\(/g) ?? []).length).toBe(6);
    expect((route.match(/limits\.settings,/g) ?? []).length).toBe(6);
  });
  it("it is mounted inside the signed-in router (after sign-in, profile and security), before /shops", () => {
    const mount = app.indexOf('api.use("/admin/company-ai"');
    expect(mount).toBeGreaterThan(app.indexOf("api.use(enforceSecurity("));
    expect(mount).toBeLessThan(app.indexOf('api.use("/shops", shopsRouter'));
    expect(app.slice(0, mount)).toMatch(/api\.use\(requireAuth\(/);
  });
  it("requests are strict schemas of the shared package", () => {
    const shared = strip(
      readFileSync(new URL("../../../shared/src/admin-company-ai.ts", import.meta.url), "utf8"),
    );
    for (const name of [
      "adminCostRequestSchema",
      "adminReportsQuerySchema",
      "adminCostsQuerySchema",
    ])
      expect(shared).toMatch(new RegExp(`${name} = z\\.object\\([\\s\\S]*?\\.strict\\(\\)`));
    expect(shared).not.toMatch(/user_id|shop_id/);
  });
});
