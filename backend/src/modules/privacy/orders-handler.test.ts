import { describe, expect, it } from "vitest";
import { ordersHandler } from "./orders-handler.js";
import type { Queryable } from "../../db/pool.js";

// Phase 99: the orders handler with a recording fake. The real rules (blank only, nothing else) are in the order trigger (supabase/tests/orders.sql).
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

describe("ordersHandler", () => {
  it("covers public.orders and erases, as the data map says", () => {
    expect(ordersHandler.id).toBe("orders");
    expect(ordersHandler.tables).toEqual(["public.orders"]);
    expect(ordersHandler.erase).toBeDefined();
  });
  it("erase turns the privacy flag on for this transaction, then blanks only the two personal columns of this customer's orders", async () => {
    const f = fake((sql) => (sql.startsWith("update") ? [{}, {}] : []));
    expect(await ordersHandler.erase!(f.q, ctx)).toEqual({ orders_anonymized: 2 });
    expect(f.calls[0]!.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    const upd = f.calls[1]!;
    expect(upd.values).toEqual([SHOP, CUSTOMER]);
    expect(upd.sql).toMatch(
      /set customer_snapshot = '\{\}'::jsonb, shipping_address = '\{\}'::jsonb\s+where shop_id = \$1 and customer_id = \$2/,
    );
    expect(upd.sql).not.toMatch(/total_minor|status|delete/i);
    expect(f.calls.some((c) => /^\s*delete/i.test(c.sql))).toBe(false);
  });
  it("export gives orders with items and history, pinned to the shop and the customer; nothing is asked when there are no orders", async () => {
    const oid = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const f = fake((sql) =>
      sql.includes("from public.orders")
        ? [{ id: oid, created_at: new Date("2026-12-01T00:00:00Z"), total_minor: 500 }]
        : [{ order_id: oid }],
    );
    const out = (await ordersHandler.export(f.q, ctx)) as {
      orders: Record<string, unknown>[];
      items: unknown[];
      events: unknown[];
    };
    expect(out.orders[0]).toMatchObject({ id: oid, created_at: "2026-12-01T00:00:00.000Z" });
    expect(out.items).toHaveLength(1);
    expect(out.events).toHaveLength(1);
    for (const c of f.calls.filter((x) => !x.sql.startsWith("select set_config")))
      expect(c.values![0], c.sql).toBe(SHOP);
    const none = fake(() => []);
    expect(await ordersHandler.export(none.q, ctx)).toEqual({ orders: [], items: [], events: [] });
    expect(none.calls.filter((c) => !c.sql.startsWith("select set_config"))).toHaveLength(1);
  });
});
