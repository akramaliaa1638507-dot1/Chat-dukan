import type { Queryable, TxRunner } from "../../db/pool.js";
import type { OrderItemRow, OrderRow, OrdersRepo, ShopOrderSettings } from "./repo.js";
import type { OrderTotals, PricedLine, PricedVariant } from "@chatdukan/shared";

/**
 * Tests only. An in-memory stand-in for the orders repo that mimics the parts the service relies on (the version check of `submit`, the idempotency
 * key, the draft only rule). It does NOT test SQL or the trigger (supabase/tests/orders.sql does).
 */
export const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const USER = "11111111-1111-4111-8111-111111111111";
export const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const ADDRESS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const V1 = "d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1";
export const V2 = "d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2";

export function variant(
  id: string,
  price: number,
  over: Partial<PricedVariant> = {},
): PricedVariant {
  return {
    id,
    productName: `Product ${id.slice(0, 2)}`,
    variantName: "Default",
    sku: null,
    unitPriceMinor: price,
    attributes: {},
    minQuantity: 1,
    quantityStep: 1,
    sellable: true,
    ...over,
  };
}

export function makeFake(
  opts: {
    settings?: ShopOrderSettings | null;
    variants?: PricedVariant[];
    customer?: { anonymized: boolean } | null;
    address?: boolean;
  } = {},
) {
  const state = {
    settings:
      opts.settings === undefined
        ? { currency: "PKR", orderMode: "automatic", autoLimitMinor: 10_000 }
        : opts.settings,
    variants: new Map(
      (opts.variants ?? [variant(V1, 2500), variant(V2, 100)]).map((v) => [v.id, v] as const),
    ),
    customer: opts.customer === undefined ? { anonymized: false } : opts.customer,
    hasAddress: opts.address ?? true,
    orders: new Map<string, OrderRow>(),
    items: new Map<string, OrderItemRow[]>(),
    calls: [] as string[],
    audits: [] as { action: string; after: unknown }[],
    nextNumber: 1,
  };
  const repo: OrdersRepo = {
    settings: async () => state.settings,
    variants: async (_q, _s, ids) =>
      new Map(
        ids.flatMap((id) => {
          const v = state.variants.get(id);
          return v ? [[id, v] as const] : [];
        }),
      ),
    customer: async (_q, _s, id) =>
      state.customer
        ? {
            id,
            displayName: "Ayesha",
            phoneE164: "+923001234567",
            anonymized: state.customer.anonymized,
          }
        : null,
    address: async () =>
      state.hasAddress
        ? { country_code: "PK", city: "Lahore", line1: "House 1", line2: null, postal_code: null }
        : null,
    findByKey: async (_q, _s, key) =>
      [...state.orders.values()].find((o) => o.idempotencyKey === key) ?? null,
    get: async (_q, _s, id, lock) => {
      state.calls.push(`get${lock ? ":lock" : ""}`);
      return state.orders.get(id) ?? null;
    },
    items: async (_q, _s, orderId) => state.items.get(orderId) ?? [],
    insert: async (_q, _s, o) => {
      const row: OrderRow = {
        id: `00000000-0000-4000-8000-${String(state.nextNumber).padStart(12, "0")}`,
        orderNumber: state.nextNumber++,
        customerId: o.customerId,
        status: "draft",
        currency: o.currency,
        subtotalMinor: o.totals.subtotalMinor,
        discountMinor: o.totals.discountMinor,
        deliveryFeeMinor: o.totals.deliveryFeeMinor,
        taxMinor: o.totals.taxMinor,
        totalMinor: o.totals.totalMinor,
        shippingAddress: o.shippingAddress,
        customerSnapshot: o.customerSnapshot,
        placedByType: o.placedByType,
        version: 1,
        idempotencyKey: o.idempotencyKey,
        createdAt: "2026-12-06T00:00:00.000Z",
      };
      state.orders.set(row.id, row);
      state.calls.push("insert");
      return row;
    },
    insertItems: async (_q, _s, orderId, lines: readonly PricedLine[]) => {
      state.calls.push("insertItems");
      state.items.set(
        orderId,
        lines.map((l) => ({
          variantId: l.variantId,
          productName: l.productName,
          variantName: l.variantName,
          sku: l.sku,
          unitPriceMinor: l.unitPriceMinor,
          quantity: l.quantity,
          lineTotalMinor: l.lineTotalMinor,
        })),
      );
    },
    replaceItems: async (q, s, orderId, lines) => {
      state.calls.push("replaceItems");
      await repo.insertItems(q, s, orderId, lines);
    },
    transition: async (_q, _s, id, t) => {
      const o = state.orders.get(id);
      if (!o || o.version !== t.version || o.status !== t.from) return null;
      const n: OrderRow = { ...o, status: t.to, version: o.version + 1 };
      state.orders.set(id, n);
      state.calls.push(`transition:${t.from}>${t.to}${t.cancelReason ? `:${t.cancelReason}` : ""}`);
      return n;
    },
    submit: async (_q, _s, id, version, t: OrderTotals) => {
      const o = state.orders.get(id);
      if (!o || o.version !== version || o.status !== "draft") return null;
      const n: OrderRow = {
        ...o,
        status: "awaiting_confirmation",
        subtotalMinor: t.subtotalMinor,
        discountMinor: t.discountMinor,
        deliveryFeeMinor: t.deliveryFeeMinor,
        taxMinor: t.taxMinor,
        totalMinor: t.totalMinor,
        version: o.version + 1,
      };
      state.orders.set(id, n);
      state.calls.push("submit");
      return n;
    },
  };
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      // writeAudit inserts into audit_logs: record action and after
      if (sql.includes("audit_logs"))
        state.audits.push({
          action: String(
            (values ?? []).find((v) => typeof v === "string" && /^order\.[a-z_]+$/.test(v)),
          ),
          after: null,
        });
      return { rows: [] as never[], rowCount: 0 };
    },
  };
  const tx: TxRunner = {
    inShopTx: (_u, _s, fn) => fn(q),
    inUserTx: () => {
      throw new Error("not used");
    },
    inJobTx: (_s, fn) => fn(q),
    inAgentTx: () => {
      throw new Error("not used");
    },
  };
  return { repo, tx, state };
}

/** Puts an order of the fake in a given status with the two default lines (V1 x2 at 2500, V2 x3 at 100), as if a draft had been created and moved. */
export function seedOrder(
  state: ReturnType<typeof makeFake>["state"],
  status: string,
  over: Partial<OrderRow> = {},
): OrderRow {
  const id = `00000000-0000-4000-8000-${String(state.nextNumber).padStart(12, "0")}`;
  const row: OrderRow = {
    id,
    orderNumber: state.nextNumber++,
    customerId: CUSTOMER,
    status,
    currency: "PKR",
    subtotalMinor: 5300,
    discountMinor: 0,
    deliveryFeeMinor: 0,
    taxMinor: 0,
    totalMinor: 5300,
    shippingAddress: { line1: "House 1" },
    customerSnapshot: {},
    placedByType: "merchant",
    version: 3,
    idempotencyKey: `seed-${id}`,
    createdAt: "2026-12-06T00:00:00.000Z",
    ...over,
  };
  state.orders.set(id, row);
  state.items.set(id, [
    {
      variantId: V1,
      productName: "P1",
      variantName: "Default",
      sku: null,
      unitPriceMinor: 2500,
      quantity: 2,
      lineTotalMinor: 5000,
    },
    {
      variantId: V2,
      productName: "P2",
      variantName: "Default",
      sku: null,
      unitPriceMinor: 100,
      quantity: 3,
      lineTotalMinor: 300,
    },
  ]);
  return row;
}
