import type { Queryable, TxRunner } from "../../db/pool.js";
import type { Outbox, OutboxEventInput } from "../../jobs/outbox.js";
import type { DeliveriesRepo, DeliveryRow } from "./repo.js";

/**
 * Tests only. An in-memory stand-in for the deliveries repo. It mimics what the service relies on (the version and status check of every write, the idempotency
 * key, the one active delivery per order, the attempts counter and the cash time that the trigger writes). It does NOT test SQL or the trigger of migration 49
 * (supabase/tests/deliveries.sql does).
 */
export const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const MERCHANT = "11111111-1111-4111-8111-111111111111";
export const RIDER = "22222222-2222-4222-8222-222222222222";
export const RIDER2 = "33333333-3333-4333-8333-333333333333";
export const STAFF = "44444444-4444-4444-8444-444444444444";
export const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const ORDER_PREPAID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02";
export const ORDER_DRAFT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03";
export const NOW = new Date("2026-12-12T12:00:00.000Z");

export function makeFake(opts: { courierKnown?: boolean } = {}) {
  const state = {
    deliveries: new Map<string, DeliveryRow>(),
    next: 1,
    audits: [] as string[],
    events: [] as OutboxEventInput[],
    eventKeys: new Set<string>(),
    txKinds: [] as string[],
    perms: new Map<string, string[]>([
      [MERCHANT, ["delivery.assign", "delivery.read", "delivery.update"]],
      [RIDER, ["delivery.read", "delivery.update"]],
      [RIDER2, ["delivery.read", "delivery.update"]],
      [STAFF, ["orders.read"]],
    ]),
    riders: new Set<string>([RIDER, RIDER2]),
    orders: new Map<string, { status: string; currency: string; codDueMinor: number | null }>([
      [ORDER, { status: "confirmed", currency: "PKR", codDueMinor: 5000 }],
      [ORDER_PREPAID, { status: "confirmed", currency: "PKR", codDueMinor: null }],
      [ORDER_DRAFT, { status: "draft", currency: "PKR", codDueMinor: null }],
    ]),
  };
  const repo: DeliveriesRepo = {
    orderFacts: async (_q, _s, id) => state.orders.get(id) ?? null,
    permissions: async (_q, _s, userId) => state.perms.get(userId) ?? null,
    isActiveRider: async (_q, _s, userId) => state.riders.has(userId),
    findByKey: async (_q, _s, key) =>
      [...state.deliveries.values()].find((d) => d.idempotencyKey === key) ?? null,
    activeForOrder: async (_q, _s, orderId) =>
      [...state.deliveries.values()].find(
        (d) =>
          d.orderId === orderId &&
          ["requested", "assigned", "picked_up", "in_transit"].includes(d.status),
      ) ?? null,
    get: async (_q, _s, id) => state.deliveries.get(id) ?? null,
    listForOrder: async (_q, _s, orderId) =>
      [...state.deliveries.values()].filter((d) => d.orderId === orderId),
    list: async (_q, _s, o) =>
      [...state.deliveries.values()]
        .filter((d) => o.status === undefined || d.status === o.status)
        .slice(0, o.limit),
    events: async () => [],
    insert: async (_q, _s, n) => {
      const row: DeliveryRow = {
        id: `00000000-0000-4000-8000-${String(state.next++).padStart(12, "0")}`,
        orderId: n.orderId,
        method: n.method,
        courierKey: n.courierKey,
        assigneeUserId: null,
        status: "requested",
        requestedByType: n.requestedByType,
        currency: n.currency,
        codAmountMinor: n.codAmountMinor,
        codCollectedMinor: null,
        codCollectedAt: null,
        codSettledAt: null,
        failureReasonCode: null,
        statusReason: null,
        attempts: 0,
        trackingNumber: null,
        version: 1,
        idempotencyKey: n.idempotencyKey,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      };
      state.deliveries.set(row.id, row);
      return row;
    },
    move: async (_q, _s, id, w) => {
      const r = state.deliveries.get(id);
      if (!r || r.version !== w.version || r.status !== w.from) return null;
      const n: DeliveryRow = {
        ...r,
        status: w.to,
        version: r.version + 1,
        assigneeUserId: w.assigneeUserId !== undefined ? w.assigneeUserId : r.assigneeUserId,
        failureReasonCode:
          w.failureReasonCode !== undefined ? w.failureReasonCode : r.failureReasonCode,
        statusReason: w.statusReason !== undefined ? w.statusReason : r.statusReason,
        codCollectedMinor:
          w.codCollectedMinor !== undefined ? w.codCollectedMinor : r.codCollectedMinor,
        codCollectedAt: w.codCollectedMinor !== undefined ? NOW.toISOString() : r.codCollectedAt,
        attempts: w.to === "failed" ? r.attempts + 1 : r.attempts,
      };
      state.deliveries.set(id, n);
      return n;
    },
    recordCash: async (_q, _s, id, w) => {
      const r = state.deliveries.get(id);
      if (
        !r ||
        r.version !== w.version ||
        r.status !== "in_transit" ||
        r.codCollectedMinor !== null
      )
        return null;
      const n: DeliveryRow = {
        ...r,
        codCollectedMinor: w.collectedMinor,
        codCollectedAt: NOW.toISOString(),
        version: r.version + 1,
      };
      state.deliveries.set(id, n);
      return n;
    },
    settle: async (_q, _s, id, w) => {
      const r = state.deliveries.get(id);
      if (!r || r.version !== w.version || r.status !== "delivered" || r.codSettledAt !== null)
        return null;
      const n: DeliveryRow = { ...r, codSettledAt: NOW.toISOString(), version: r.version + 1 };
      state.deliveries.set(id, n);
      return n;
    },
  };
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("audit_logs"))
        state.audits.push(
          String(
            (values ?? []).find((v) => typeof v === "string" && /^delivery\.[a-z_]+$/.test(v)),
          ),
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
    inAgentTx: () => {
      throw new Error("the AI has no delivery call");
    },
    inUserTx: () => {
      throw new Error("not used");
    },
  };
  const outbox = {
    enqueue: async (_q: Queryable, i: OutboxEventInput) => {
      const key = `${i.shopId}:${i.idempotencyKey}`;
      if (state.eventKeys.has(key)) return { id: "x", inserted: false };
      state.eventKeys.add(key);
      state.events.push(i);
      return { id: "x", inserted: true };
    },
  } as unknown as Outbox;
  return {
    repo,
    tx,
    outbox,
    state,
    courierKnown: opts.courierKnown === false ? () => false : undefined,
  };
}
