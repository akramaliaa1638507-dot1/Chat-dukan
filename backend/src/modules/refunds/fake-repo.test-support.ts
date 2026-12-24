import type { Queryable, TxRunner } from "../../db/pool.js";
import type { PaymentFacts, RefundRow, RefundsRepo } from "./repo.js";

/**
 * Tests only. An in-memory stand-in for the refunds repo that mimics what the service relies on (the version and status check of every write, the idempotency
 * key, the sum of committed refunds). `transition` also mimics the database trigger of migration 47 that adds a completed refund to its payment. It does NOT
 * test SQL or the triggers (supabase/tests/refunds.sql does).
 */
export const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const USER = "11111111-1111-4111-8111-111111111111";
export const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const PAY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const PAY_UNPAID = "cccccccc-cccc-4ccc-8ccc-cccccccccc02";
export const PAY_LINK = "cccccccc-cccc-4ccc-8ccc-cccccccccc03";
export const NOW = new Date("2026-12-10T12:00:00.000Z");

export function makeFake() {
  const state = {
    payments: new Map<string, PaymentFacts>([
      [
        PAY,
        {
          id: PAY,
          orderId: ORDER,
          status: "confirmed",
          methodKey: "cod",
          providerKey: null,
          currency: "PKR",
          amountMinor: 5000,
          refundedMinor: 0,
        },
      ],
      [
        PAY_UNPAID,
        {
          id: PAY_UNPAID,
          orderId: ORDER,
          status: "pending",
          methodKey: "cod",
          providerKey: null,
          currency: "PKR",
          amountMinor: 3000,
          refundedMinor: 0,
        },
      ],
      [
        PAY_LINK,
        {
          id: PAY_LINK,
          orderId: ORDER,
          status: "confirmed",
          methodKey: "gateway_link",
          providerKey: "safepay",
          currency: "PKR",
          amountMinor: 2000,
          refundedMinor: 0,
        },
      ],
    ]),
    refunds: new Map<string, RefundRow>(),
    next: 1,
    audits: [] as string[],
    txKinds: [] as string[],
    locks: [] as string[],
    /** creation time of AI requests, to count the daily limit */
    aiTimes: [] as Date[],
  };
  const repo: RefundsRepo = {
    payment: async (_q, _s, id, lock) => {
      if (lock) state.locks.push(id);
      return state.payments.get(id) ?? null;
    },
    paidPaymentsOfOrder: async (_q, _s, orderId) =>
      [...state.payments.values()].filter(
        (p) =>
          p.orderId === orderId && (p.status === "confirmed" || p.status === "partially_refunded"),
      ),
    committedMinor: async (_q, _s, paymentId) =>
      [...state.refunds.values()]
        .filter(
          (r) =>
            r.paymentId === paymentId && ["approved", "processing", "completed"].includes(r.status),
        )
        .reduce((a, r) => a + r.amountMinor, 0),
    findByKey: async (_q, _s, key) =>
      [...state.refunds.values()].find((r) => r.idempotencyKey === key) ?? null,
    get: async (_q, _s, id) => state.refunds.get(id) ?? null,
    listByPayment: async (_q, _s, paymentId) =>
      [...state.refunds.values()].filter((r) => r.paymentId === paymentId),
    listByOrder: async (_q, _s, orderId) =>
      [...state.refunds.values()].filter((r) => r.orderId === orderId),
    listByStatus: async (_q, _s, statuses, limit) =>
      [...state.refunds.values()]
        .filter((r) => statuses.includes(r.status))
        .reverse()
        .slice(0, limit),
    insert: async (_q, _s, n) => {
      const row: RefundRow = {
        id: `00000000-0000-4000-8000-${String(state.next++).padStart(12, "0")}`,
        paymentId: n.paymentId,
        orderId: n.orderId,
        returnId: n.returnId,
        amountMinor: n.amountMinor,
        currency: n.currency,
        status: "requested",
        mode: n.mode,
        reasonCode: n.reasonCode,
        requestedByType: n.requestedByType,
        decidedAt: null,
        statusReason: null,
        externalRefundId: null,
        completedAt: null,
        version: 1,
        idempotencyKey: n.idempotencyKey,
        createdAt: NOW.toISOString(),
      };
      state.refunds.set(row.id, row);
      if (n.requestedByType === "ai") state.aiTimes.push(NOW);
      return row;
    },
    transition: async (_q, _s, id, w) => {
      const r = state.refunds.get(id);
      if (!r || r.version !== w.version || r.status !== w.from) return null;
      const n: RefundRow = {
        ...r,
        status: w.to,
        statusReason: w.reason,
        version: r.version + 1,
        decidedAt: w.to === "approved" || w.to === "rejected" ? NOW.toISOString() : r.decidedAt,
        completedAt: w.to === "completed" ? NOW.toISOString() : r.completedAt,
      };
      state.refunds.set(id, n);
      if (w.to === "completed") {
        const p = state.payments.get(r.paymentId) as PaymentFacts;
        const refunded = p.refundedMinor + r.amountMinor;
        state.payments.set(p.id, {
          ...p,
          refundedMinor: refunded,
          status: refunded === p.amountMinor ? "refunded" : "partially_refunded",
        });
      }
      return n;
    },
    aiRequestsSince: async (_q, _s, since) =>
      state.aiTimes.filter((t) => t.getTime() >= since.getTime()).length,
  };
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("audit_logs"))
        state.audits.push(
          String((values ?? []).find((v) => typeof v === "string" && /^refund\.[a-z_]+$/.test(v))),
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
