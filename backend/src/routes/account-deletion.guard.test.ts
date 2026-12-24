import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 160: text checks over the account deletion route, module and wiring. They fail when a route reads a person from the request, reaches the database
// directly, loses the second factor check or its rate limit, is mounted outside the signed-in router, or when the module starts to erase.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (p: string): string => strip(readFileSync(new URL(p, import.meta.url), "utf8"));
const route = read("./account-deletion.ts");
const app = read("../app.ts");
const repo = read("../modules/account-deletion/repo.ts");
const service = read("../modules/account-deletion/service.ts");

describe("account deletion route and module", () => {
  it("the person is only getAuth(req).userId; never from the URL, the query or the body", () => {
    expect((route.match(/getAuth\(req\)\.userId/g) ?? []).length).toBe(4);
    expect(route).not.toMatch(
      /req\.params|req\.query|req\.body\.(user|shop)|requireShop|IdentityStore/,
    );
  });
  it("the route talks to the service only", () => {
    expect(route).not.toMatch(/\.query\(|inUserTx|inJobTx|db\/pool|private\./);
  });
  it("exactly four routes, each with the rate limit; starting has requireAal2 and cancelling does not need it", () => {
    expect((route.match(/router\.(get|post)\(/g) ?? []).length).toBe(4);
    expect((route.match(/limits\.settings,/g) ?? []).length).toBe(4);
    expect((route.match(/requireAal2\(\)/g) ?? []).length).toBe(1);
    expect(route).toMatch(/router\.post\("\/", limits\.settings, requireAal2\(\)/);
  });
  it("mounted inside the signed-in router, after the security check", () => {
    const mount = app.indexOf('api.use("/me/delete"');
    expect(mount).toBeGreaterThan(app.indexOf("api.use(enforceSecurity("));
    expect(mount).toBeLessThan(app.indexOf('api.use("/shops", shopsRouter'));
  });
  it("the repo calls only the four functions of migration 61, each in a transaction of the person, and no table", () => {
    expect([...repo.matchAll(/private\.([a-z_]+)\(/g)].map((m) => m[1]).sort()).toEqual([
      "account_deletion_current",
      "account_deletion_sole_owner_shops",
      "cancel_account_deletion",
      "request_account_deletion",
    ]);
    expect(repo).not.toMatch(/inJobTx|inShopTx|\b(insert|update|delete)\s/i);
    expect(repo).not.toMatch(/from\s+(public|private|auth)\.[a-z_]+\s*(where|$|\))/);
  });
  it("the service and the repo erase nothing and call no Supabase", () => {
    expect(service + repo).not.toMatch(/auth\/v1|SERVICE_ROLE|fetch\(|erased_at|delete from/i);
  });
  it("phase 162: the wait guard is installed after the security check and before every other route, and start and cancel clear it", () => {
    const guard = app.indexOf("api.use(deletionGuard.middleware)");
    expect(guard).toBeGreaterThan(app.indexOf("api.use(enforceSecurity("));
    expect(guard).toBeLessThan(app.indexOf('api.use("/me/delete"'));
    expect(guard).toBeLessThan(app.indexOf('api.use("/admin/company-ai"'));
    expect(app).toContain("withInvalidation(");
  });
  it("phase 162: the only call to the sign-in service is one DELETE of one user", () => {
    const admin = read("../modules/account-deletion/auth-admin.ts");
    expect((admin.match(/fetch|doFetch\(/g) ?? []).length).toBeGreaterThan(0);
    expect((admin.match(/method: "/g) ?? []).length).toBe(1);
    expect(admin).toContain('method: "DELETE"');
    expect(admin).toContain("/auth/v1/admin/users/");
  });
});
