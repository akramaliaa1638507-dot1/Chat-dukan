import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 163: text checks that a closed or suspended shop stops in the three places that matter. They fail when the worker forgets to pass the check to the
// job runtime, when the runtime stops asking before a handler runs, when the member API stops refusing, or when the migration loses its safety.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string): string => readFileSync(resolve(root, p), "utf8");
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("a closed or suspended shop stops", () => {
  it("the worker always gives the job runtime the shop check", () => {
    expect(strip(read("backend/src/worker.ts"))).toContain("shopRunning: pgShopRunning(tx),");
  });
  it("the runtime asks before the handler of an outbox event and of a webhook event, and completes the dropped row", () => {
    const rt = strip(read("backend/src/jobs/runtime.ts"));
    const ask = [...rt.matchAll(/deps\.shopRunning && !\(await deps\.shopRunning\(shopId\)\)/g)];
    expect(ask).toHaveLength(2);
    expect(rt.indexOf("deps.shopRunning")).toBeLessThan(
      rt.indexOf("deps.outboxHandlers.get(row.eventType)"),
    );
    expect(rt.lastIndexOf("deps.shopRunning")).toBeLessThan(
      rt.indexOf("deps.webhookHandlers.get(row.providerKey)"),
    );
    expect(rt).toContain("await outbox.complete(shopId, eventId);");
    expect(rt).toContain("await inbox.complete(eventId);");
  });
  it("the member API refuses a suspended or closed shop in requireShop, the one place every /shops/:shopId route passes", () => {
    const mw = strip(read("backend/src/identity/middleware.ts"));
    expect(mw).toContain('membership.status === "suspended" || membership.status === "closed"');
    expect(mw).toContain('"shop_not_active"');
    expect(mw.indexOf("shop_not_active")).toBeLessThan(
      mw.indexOf("membership.permissions.includes(permission)"),
    );
  });
  it("migration 63: definer, empty search path, system only, worker only, only onboarding and active run", () => {
    const sql = read("supabase/migrations/20261226120000_shop_running.sql").replace(/^--.*$/gm, "");
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = ''");
    expect(sql).toContain("private.current_actor_type() <> 'system'");
    expect(sql).toContain("to app_worker;");
    expect(sql).not.toMatch(/to (app_api|authenticated|anon|public)\b/);
    expect(sql).toContain("v_status in ('onboarding', 'active')");
    expect(sql).not.toMatch(/\b(insert|update|delete)\s/i);
    expect(read("supabase/tests/run-all.sh")).toContain("shop_running.sql");
  });
});
