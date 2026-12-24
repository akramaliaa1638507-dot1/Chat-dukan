import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 151: text checks over scenario (b) (loadtests/last-unit) and the invariants of scenario (f) (loadtests/verify/invariants.sql). pgbench cannot run in CI, so these fail only when
// the loaded statement drifts from the real one in the inventory repo, when run.sh loses its checks, or when the invariants stop naming real tables and columns.
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const squash = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim().toLowerCase();

describe("load tests, phase 151", () => {
  it("scenario (b) loads the very statement of reserveLevel (same table, same condition)", () => {
    const repo = squash(read("backend/src/modules/inventory/repo.ts"));
    expect(repo).toContain(
      "update public.inventory_levels set reserved = reserved + $3 where shop_id = $1 and variant_id = $2 and on_hand - reserved >= $3",
    );
    const script = squash(read("loadtests/last-unit/reserve.pgbench"));
    expect(script).toContain(
      "update public.inventory_levels set reserved = reserved + 1 where shop_id = '__shop_id__' and variant_id = '__variant_id__' and on_hand - reserved >= 1",
    );
  });
  it("run.sh is for staging with checked inputs, sets up, loads, then verifies", () => {
    const run = read("loadtests/last-unit/run.sh");
    expect(run).toContain("set -euo pipefail");
    expect(run).toContain(': "${DATABASE_URL:?');
    expect(run).toContain("UUID='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'");
    const order = ["setup.sql", "pgbench -n", "verify.sql"].map((x) => run.indexOf(x));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("setup refuses a variant with open reservations and the verify names the two results", () => {
    expect(read("loadtests/last-unit/setup.sql")).toContain("status = 'active'");
    expect(read("loadtests/last-unit/setup.sql")).toContain("select 1 / 0;");
    const verify = read("loadtests/last-unit/verify.sql");
    expect(verify).toContain("as exactly_one_won");
    expect(verify).toContain("as never_negative");
  });
  it("the invariants use tables and columns that exist in the migrations", () => {
    const sql = read("loadtests/verify/invariants.sql");
    const migrations = [
      "20261109120000_inventory.sql",
      "20261205160000_orders.sql",
      "20261206120000_payments.sql",
      "20261111120000_webhook_inbox.sql",
      "20261113120000_customers_conversations.sql",
    ]
      .map((f) => read(`supabase/migrations/${f}`))
      .join("\n");
    for (const t of [
      "inventory_levels",
      "stock_reservations",
      "inventory_movements",
      "orders",
      "payments",
      "messages",
    ])
      expect(sql).toContain(`public.${t}`);
    expect(sql).toContain("private.webhook_events");
    for (const c of [
      "finished_at",
      "idempotency_key",
      "locked_until",
      "attempts",
      "external_message_id",
    ])
      expect(migrations).toContain(c);
    expect((sql.match(/Information [AB]:/g) ?? []).length).toBe(2);
  });
});
