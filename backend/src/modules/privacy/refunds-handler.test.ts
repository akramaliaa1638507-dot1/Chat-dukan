import { describe, expect, it } from "vitest";
import { refundsHandler } from "./refunds-handler.js";
import type { Queryable } from "../../db/pool.js";

// Phase 111: the refunds handler with a recording fake. It only exports; the rules of what a refund may hold are in migration 47 (supabase/tests/refunds.sql).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ctx = { shopId: SHOP, customerId: CUSTOMER, now: new Date("2026-12-10T00:00:00Z") };
function fake(answer: (sql: string) => Record<string, unknown>[]) {
  const calls: { sql: string; values: unknown[] | undefined }[] = [];
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      const rows = answer(sql);
      return { rows: rows as never[], rowCount: rows.length };
    },
  };
  return { q, calls };
}
const real = (calls: { sql: string; values: unknown[] | undefined }[]) =>
  calls.filter((c) => !c.sql.startsWith("select set_config"));

describe("refundsHandler", () => {
  it("covers public.refunds and public.returns, exports and does not erase (the data map says kept as proof)", () => {
    expect(refundsHandler.id).toBe("refunds");
    expect(refundsHandler.tables).toEqual(["public.refunds", "public.returns"]);
    expect(refundsHandler.erase).toBeUndefined();
  });
  it("export gives the refunds and returns of the customer (through the orders of that customer) with their history, pinned to the shop", async () => {
    const rid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const tid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const f = fake((sql) => {
      if (sql.includes("from public.refunds r"))
        return [{ id: rid, created_at: new Date("2026-12-01T00:00:00Z"), amount_minor: 500 }];
      if (sql.includes("from public.returns t"))
        return [{ id: tid, created_at: new Date("2026-12-02T00:00:00Z") }];
      return [{ x: 1 }];
    });
    const out = (await refundsHandler.export(f.q, ctx)) as Record<
      string,
      Record<string, unknown>[]
    >;
    expect(out["refunds"]?.[0]).toMatchObject({ id: rid, created_at: "2026-12-01T00:00:00.000Z" });
    expect(out["returns"]?.[0]).toMatchObject({ id: tid, created_at: "2026-12-02T00:00:00.000Z" });
    for (const k of ["refund_events", "return_items", "return_events"])
      expect(out[k], k).toHaveLength(1);
    expect(f.calls[0]!.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    const main = f.calls[1]!;
    expect(main.values).toEqual([SHOP, CUSTOMER]);
    expect(main.sql).toMatch(
      /join public\.orders o on o\.shop_id = r\.shop_id and o\.id = r\.order_id/,
    );
    expect(main.sql).toMatch(/where r\.shop_id = \$1 and o\.customer_id = \$2/);
    for (const c of real(f.calls)) expect(c.values![0], c.sql).toBe(SHOP);
  });
  it("asks for nothing more when there are none", async () => {
    const f = fake(() => []);
    expect(await refundsHandler.export(f.q, ctx)).toEqual({
      refunds: [],
      refund_events: [],
      returns: [],
      return_items: [],
      return_events: [],
    });
    expect(real(f.calls)).toHaveLength(2);
  });
  it("never writes: no update, no delete, no insert", async () => {
    const f = fake(() => [{ id: "x" }]);
    await refundsHandler.export(f.q, ctx);
    for (const c of f.calls) expect(c.sql).not.toMatch(/^\s*(update|delete|insert)/i);
  });
  it("the export does not include the provider's refund id or the person ids", async () => {
    const f = fake(() => []);
    await refundsHandler.export(f.q, ctx);
    for (const c of real(f.calls))
      expect(c.sql).not.toMatch(/external_refund_id|requested_by\b|decided_by|idempotency_key/);
  });
});
