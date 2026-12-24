import { describe, expect, it } from "vitest";
import { pgOrdersRepo } from "./repo.js";
import type { Queryable } from "../../db/pool.js";
import { CUSTOMER, SHOP, V1 } from "./fake-repo.test-support.js";

// Phase 100: the statements of the orders repo against a recording fake: the shop is always the first value, money comes back as numbers.
type Call = { sql: string; values: unknown[] | undefined };
function fake(answer: (sql: string) => Record<string, unknown>[] = () => []) {
  const calls: Call[] = [];
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      const rows = answer(sql);
      return { rows: rows as never[], rowCount: rows.length };
    },
  };
  return { q, calls };
}
const orderRow = {
  id: "00000000-0000-4000-8000-000000000001",
  order_number: "7",
  customer_id: CUSTOMER,
  status: "draft",
  currency: "PKR",
  subtotal_minor: "5300",
  discount_minor: "0",
  delivery_fee_minor: "0",
  tax_minor: "0",
  total_minor: "5300",
  shipping_address: {},
  customer_snapshot: {},
  placed_by_type: "merchant",
  version: 1,
  idempotency_key: "k",
  created_at: new Date("2026-12-06T00:00:00Z"),
};
const totals = {
  subtotalMinor: 5300,
  discountMinor: 0,
  deliveryFeeMinor: 0,
  taxMinor: 0,
  totalMinor: 5300,
};

describe("pgOrdersRepo", () => {
  it("every statement is pinned to the shop as its first value", async () => {
    const f = fake((sql) =>
      sql.includes("returning") || sql.includes("from public.orders") ? [orderRow] : [],
    );
    const r = pgOrdersRepo;
    await r.settings(f.q, SHOP);
    await r.variants(f.q, SHOP, [V1]);
    await r.customer(f.q, SHOP, CUSTOMER);
    await r.address(f.q, SHOP, CUSTOMER, V1);
    await r.findByKey(f.q, SHOP, "k");
    await r.get(f.q, SHOP, orderRow.id, true);
    await r.items(f.q, SHOP, orderRow.id);
    await r.insert(f.q, SHOP, {
      customerId: CUSTOMER,
      currency: "PKR",
      totals,
      shippingAddress: {},
      customerSnapshot: {},
      placedByType: "merchant",
      idempotencyKey: "k",
      sourceChannelKey: null,
    });
    await r.submit(f.q, SHOP, orderRow.id, 1, totals);
    for (const c of f.calls) {
      expect(c.values?.[0], c.sql).toBe(SHOP);
      expect(c.sql, c.sql).toMatch(/shop_id|\.id = \$1/);
    }
  });
  it("money and numbers come back as numbers; the order is a plain row", async () => {
    const o = await pgOrdersRepo.get(fake(() => [orderRow]).q, SHOP, orderRow.id, false);
    expect(o).toMatchObject({
      orderNumber: 7,
      subtotalMinor: 5300,
      totalMinor: 5300,
      version: 1,
      createdAt: "2026-12-06T00:00:00.000Z",
    });
  });
  it("get locks the row only when asked", async () => {
    const a = fake(() => [orderRow]);
    await pgOrdersRepo.get(a.q, SHOP, orderRow.id, true);
    const b = fake(() => [orderRow]);
    await pgOrdersRepo.get(b.q, SHOP, orderRow.id, false);
    expect(a.calls[0]!.sql).toMatch(/ for update$/);
    expect(b.calls[0]!.sql).not.toMatch(/for update/);
  });
  it("a variant is sellable only when both the variant and its product are active", async () => {
    const row = (vs: string, ps: string) => ({
      id: V1,
      vname: "L",
      sku: null,
      price: "2500",
      attributes: {},
      vstatus: vs,
      pname: "Shirt",
      pstatus: ps,
      min_q: "1.0000",
      step: "1.0000",
    });
    for (const [vs, ps, ok] of [
      ["active", "active", true],
      ["archived", "active", false],
      ["active", "draft", false],
      ["active", "archived", false],
    ] as const) {
      const m = await pgOrdersRepo.variants(fake(() => [row(vs, ps)]).q, SHOP, [V1]);
      expect(m.get(V1)).toMatchObject({
        sellable: ok,
        unitPriceMinor: 2500,
        minQuantity: 1,
        quantityStep: 1,
      });
    }
    const none = fake();
    expect((await pgOrdersRepo.variants(none.q, SHOP, [])).size).toBe(0);
    expect(none.calls).toHaveLength(0);
  });
  it("settings: no row of settings means approval mode with no limit; the currency is the shop's", async () => {
    expect(
      await pgOrdersRepo.settings(
        fake(() => [{ currency: "PKR", order_mode: null, limit: null }]).q,
        SHOP,
      ),
    ).toEqual({ currency: "PKR", orderMode: "approval", autoLimitMinor: null });
    expect(
      await pgOrdersRepo.settings(
        fake(() => [{ currency: "PKR", order_mode: "automatic", limit: "10000" }]).q,
        SHOP,
      ),
    ).toEqual({ currency: "PKR", orderMode: "automatic", autoLimitMinor: 10000 });
    expect(await pgOrdersRepo.settings(fake().q, SHOP)).toBeNull();
  });
  it("submit changes the status and the totals in ONE statement that needs the version and the draft state", async () => {
    const f = fake(() => []);
    expect(await pgOrdersRepo.submit(f.q, SHOP, orderRow.id, 3, totals)).toBeNull();
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.sql).toMatch(
      /set status = 'awaiting_confirmation'.*version = version \+ 1\s+where shop_id = \$1 and id = \$2 and version = \$3 and status = 'draft'/s,
    );
    expect(f.calls[0]!.values).toEqual([SHOP, orderRow.id, 3, 5300, 0, 0, 0, 5300]);
  });
  it("replaceItems deletes the old lines of this order, then inserts the new ones", async () => {
    const f = fake();
    await pgOrdersRepo.replaceItems(f.q, SHOP, orderRow.id, [
      {
        variantId: V1,
        productName: "P",
        variantName: "V",
        sku: null,
        unitPriceMinor: 10,
        quantity: 2,
        lineTotalMinor: 20,
        attributes: {},
      },
    ]);
    expect(f.calls[0]!.sql).toMatch(
      /^delete from public\.order_items where shop_id = \$1 and order_id = \$2$/,
    );
    expect(f.calls[1]!.sql).toMatch(/^insert into public\.order_items/);
    expect(f.calls[1]!.values).toEqual([SHOP, orderRow.id, V1, "P", "V", null, 10, 2, 20, "{}"]);
  });
  it("insert never sets the number, the status, the version or the approval: the database does", async () => {
    const f = fake(() => [orderRow]);
    await pgOrdersRepo.insert(f.q, SHOP, {
      customerId: CUSTOMER,
      currency: "PKR",
      totals,
      shippingAddress: { pickup: true },
      customerSnapshot: {},
      placedByType: "merchant",
      idempotencyKey: "k",
      sourceChannelKey: "whatsapp",
    });
    const cols =
      (f.calls[0]!.sql.match(/insert into public\.orders \(([^)]*)\)/) ?? ["", ""])[1] ?? "";
    for (const forbidden of [
      "order_number",
      "status",
      "version",
      "approved_by",
      "approved_at",
      "cancel_reason",
    ])
      expect(cols, forbidden).not.toContain(forbidden);
  });
});
