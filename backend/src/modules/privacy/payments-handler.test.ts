import { describe, expect, it } from "vitest";
import { paymentsHandler } from "./payments-handler.js";
import type { Queryable } from "../../db/pool.js";

// Phase 104: the payments handler with a recording fake. It only exports; the rules of what a payment may hold are in migration 46 (supabase/tests/payments.sql).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ctx = { shopId: SHOP, customerId: CUSTOMER, now: new Date("2026-12-06T00:00:00Z") };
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

describe("paymentsHandler", () => {
  it("covers public.payments, exports and does not erase (the data map says kept as proof)", () => {
    expect(paymentsHandler.id).toBe("payments");
    expect(paymentsHandler.tables).toEqual(["public.payments"]);
    expect(paymentsHandler.erase).toBeUndefined();
  });
  it("export gives the customer's payments (through the orders of that customer) with their history, pinned to the shop; nothing more is asked when there are none", async () => {
    const pid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const f = fake((sql) =>
      sql.includes("from public.payments p")
        ? [{ id: pid, created_at: new Date("2026-12-01T00:00:00Z"), amount_minor: 500 }]
        : [{ payment_id: pid }],
    );
    const out = (await paymentsHandler.export(f.q, ctx)) as {
      payments: Record<string, unknown>[];
      events: unknown[];
    };
    expect(out.payments[0]).toMatchObject({ id: pid, created_at: "2026-12-01T00:00:00.000Z" });
    expect(out.events).toHaveLength(1);
    expect(f.calls[0]!.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    const main = f.calls[1]!;
    expect(main.values).toEqual([SHOP, CUSTOMER]);
    expect(main.sql).toMatch(
      /join public\.orders o on o\.shop_id = p\.shop_id and o\.id = p\.order_id/,
    );
    expect(main.sql).toMatch(/where p\.shop_id = \$1 and o\.customer_id = \$2/);
    for (const c of f.calls.filter((x) => !x.sql.startsWith("select set_config")))
      expect(c.values![0], c.sql).toBe(SHOP);
    const none = fake(() => []);
    expect(await paymentsHandler.export(none.q, ctx)).toEqual({ payments: [], events: [] });
    expect(none.calls.filter((c) => !c.sql.startsWith("select set_config"))).toHaveLength(1);
  });
  it("never writes: no update, no delete, no insert", async () => {
    const f = fake(() => []);
    await paymentsHandler.export(f.q, ctx);
    for (const c of f.calls) expect(c.sql).not.toMatch(/^\s*(update|delete|insert)/i);
  });
  it("the export does not include the proof picture link or the payment link", async () => {
    const f = fake(() => []);
    await paymentsHandler.export(f.q, ctx);
    const main = f.calls[1]!.sql;
    expect(main).not.toMatch(/proof_media_id|payment_link_url|external_payment_id/);
  });
});
