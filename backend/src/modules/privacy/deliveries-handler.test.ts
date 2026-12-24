import { describe, expect, it } from "vitest";
import { deliveriesHandler } from "./deliveries-handler.js";
import type { Queryable } from "../../db/pool.js";

// Phase 116: the deliveries handler with a recording fake. It only exports; what a delivery may hold is decided by migration 49 (supabase/tests/deliveries.sql).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ctx = { shopId: SHOP, customerId: CUSTOMER, now: new Date("2026-12-12T00:00:00Z") };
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

describe("deliveriesHandler", () => {
  it("covers public.deliveries, exports and does not erase (the data map says kept as proof)", () => {
    expect(deliveriesHandler.id).toBe("deliveries");
    expect(deliveriesHandler.tables).toEqual(["public.deliveries"]);
    expect(deliveriesHandler.erase).toBeUndefined();
  });
  it("exports the deliveries of the customer through the customer's orders, with their history, pinned to the shop", async () => {
    const did = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const f = fake((sql) =>
      sql.includes("from public.deliveries d")
        ? [{ id: did, created_at: new Date("2026-12-01T00:00:00Z"), status: "delivered" }]
        : [{ x: 1 }],
    );
    const out = (await deliveriesHandler.export(f.q, ctx)) as Record<
      string,
      Record<string, unknown>[]
    >;
    expect(out["deliveries"]?.[0]).toMatchObject({
      id: did,
      created_at: "2026-12-01T00:00:00.000Z",
      status: "delivered",
    });
    expect(out["delivery_events"]).toHaveLength(1);
    expect(f.calls[0]!.sql).toBe("select set_config('app.privacy_request', 'on', true)");
    const main = f.calls[1]!;
    expect(main.values).toEqual([SHOP, CUSTOMER]);
    expect(main.sql).toMatch(
      /join public\.orders o on o\.shop_id = d\.shop_id and o\.id = d\.order_id/,
    );
    expect(main.sql).toMatch(/where d\.shop_id = \$1 and o\.customer_id = \$2/);
    for (const c of real(f.calls)) expect(c.values![0], c.sql).toBe(SHOP);
  });
  it("asks for nothing more when there are none", async () => {
    const f = fake(() => []);
    expect(await deliveriesHandler.export(f.q, ctx)).toEqual({
      deliveries: [],
      delivery_events: [],
    });
    expect(real(f.calls)).toHaveLength(1);
  });
  it("never writes, and does not export the rider's or any person's id, the external shipment id or the key", async () => {
    const f = fake(() => [{ id: "x" }]);
    await deliveriesHandler.export(f.q, ctx);
    for (const c of f.calls) {
      expect(c.sql).not.toMatch(/^\s*(update|delete|insert)/i);
      expect(c.sql).not.toMatch(
        /assignee_user_id|requested_by\b|external_shipment_id|idempotency_key|actor_id/,
      );
    }
  });
});
