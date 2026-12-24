import type { Queryable, TxRunner } from "../../db/pool.js";
import type { OrderForReturn, ReturnItemRow, ReturnRow, ReturnsRepo } from "./repo.js";

/**
 * Tests only. An in-memory stand-in for the returns repo that mimics what the service relies on (the version and status check of every write, the key, the
 * claimed quantities, the one open return per order). It does NOT test SQL or the triggers (supabase/tests/refunds.sql does).
 */
export const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const USER = "11111111-1111-4111-8111-111111111111";
export const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const ORDER_OPEN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02";
export const ITEM1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
export const ITEM2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02";
export const NOW = new Date("2026-12-11T12:00:00.000Z");
const DAY = 86_400_000;

export function makeFake(
  opts: { windowDays?: number | null; completedDaysAgo?: number | null } = {},
) {
  const state = {
    orders: new Map<string, OrderForReturn>([
      [
        ORDER,
        {
          id: ORDER,
          status: "completed",
          completedAt:
            opts.completedDaysAgo === null
              ? null
              : new Date(NOW.getTime() - (opts.completedDaysAgo ?? 2) * DAY).toISOString(),
        },
      ],
      [ORDER_OPEN, { id: ORDER_OPEN, status: "accepted", completedAt: null }],
    ]),
    lines: [
      { id: ITEM1, quantity: 3 },
      { id: ITEM2, quantity: 1 },
    ],
    windowDays: opts.windowDays === undefined ? 7 : opts.windowDays,
    returns: new Map<string, ReturnRow>(),
    items: new Map<string, ReturnItemRow[]>(),
    next: 1,
    audits: [] as string[],
    txKinds: [] as string[],
  };
  const repo: ReturnsRepo = {
    order: async (_q, _s, id) => state.orders.get(id) ?? null,
    orderItems: async () => state.lines,
    windowDays: async () => state.windowDays,
    claimedQuantities: async (_q, _s, orderId) => {
      const m = new Map<string, number>();
      for (const r of state.returns.values()) {
        if (r.orderId !== orderId || r.status === "rejected" || r.outcome === "item_never_sent")
          continue;
        for (const i of state.items.get(r.id) ?? [])
          m.set(i.orderItemId, (m.get(i.orderItemId) ?? 0) + i.quantity);
      }
      return m;
    },
    hasOpenReturn: async (_q, _s, orderId) =>
      [...state.returns.values()].some(
        (r) => r.orderId === orderId && ["requested", "approved", "received"].includes(r.status),
      ),
    findByKey: async (_q, _s, key) =>
      [...state.returns.values()].find((r) => r.idempotencyKey === key) ?? null,
    get: async (_q, _s, id) => state.returns.get(id) ?? null,
    listByOrder: async (_q, _s, orderId) =>
      [...state.returns.values()].filter((r) => r.orderId === orderId),
    items: async (_q, _s, id) => state.items.get(id) ?? [],
    insert: async (_q, _s, n) => {
      const row: ReturnRow = {
        id: `00000000-0000-4000-8000-${String(state.next++).padStart(12, "0")}`,
        orderId: n.orderId,
        status: "requested",
        requestedByType: n.requestedByType,
        reasonCode: n.reasonCode,
        outcome: null,
        statusReason: null,
        decidedAt: null,
        receivedAt: null,
        closedAt: null,
        version: 1,
        idempotencyKey: n.idempotencyKey,
        createdAt: NOW.toISOString(),
      };
      state.returns.set(row.id, row);
      return row;
    },
    insertItem: async (_q, _s, returnId, item) => {
      state.items.set(returnId, [...(state.items.get(returnId) ?? []), item]);
    },
    transition: async (_q, _s, id, w) => {
      const r = state.returns.get(id);
      if (!r || r.version !== w.version || r.status !== w.from) return null;
      const t = NOW.toISOString();
      const n: ReturnRow = {
        ...r,
        status: w.to,
        statusReason: w.reason,
        outcome: w.outcome,
        version: r.version + 1,
        decidedAt: w.to === "approved" || w.to === "rejected" ? t : r.decidedAt,
        receivedAt: w.to === "received" ? t : r.receivedAt,
        closedAt: w.to === "closed" ? t : r.closedAt,
      };
      state.returns.set(id, n);
      return n;
    },
    staleApproved: async (_q, _s, before, limit) =>
      [...state.returns.values()]
        .filter(
          (r) =>
            r.status === "approved" &&
            r.decidedAt !== null &&
            Date.parse(r.decidedAt) <= before.getTime(),
        )
        .slice(0, limit),
  };
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("audit_logs"))
        state.audits.push(
          String((values ?? []).find((v) => typeof v === "string" && /^return\.[a-z_]+$/.test(v))),
        );
      return { rows: [] as never[], rowCount: 0 };
    },
  };
  const tx: TxRunner = {
    inShopTx: (_u, _s, fn) => {
      state.txKinds.push("shop");
      return fn(q);
    },
    inJobTx: (_s, fn) => {
      state.txKinds.push("job");
      return fn(q);
    },
    inAgentTx: (_s, fn) => {
      state.txKinds.push("agent");
      return fn(q);
    },
    inUserTx: () => {
      throw new Error("not used");
    },
  };
  return { repo, tx, state };
}
