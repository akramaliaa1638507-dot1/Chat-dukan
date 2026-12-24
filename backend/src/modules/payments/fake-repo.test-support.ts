import type { Queryable, TxRunner } from "../../db/pool.js";
import type { OrderFacts, PaymentRow, PaymentsRepo } from "./repo.js";

/**
 * Tests only. An in-memory stand-in for the payments repo that mimics what the service relies on (the version and status check of every write, the idempotency
 * key, the lookup of a quoted transaction id across the shop). It does NOT test SQL or the trigger (supabase/tests/payments.sql does).
 */
export const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const USER = "11111111-1111-4111-8111-111111111111";
export const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const ORDER2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02";
export const MEDIA = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const ACCOUNT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const NOW = new Date("2026-12-06T12:00:00.000Z");

export function makeFake(opts: { orders?: OrderFacts[]; timezone?: string | null } = {}) {
  const state = {
    orders: new Map(
      (
        opts.orders ?? [
          { id: ORDER, status: "accepted", currency: "PKR", totalMinor: 5300 },
          { id: ORDER2, status: "draft", currency: "PKR", totalMinor: 900 },
        ]
      ).map((o) => [o.id, o] as const),
    ),
    payments: new Map<string, PaymentRow>(),
    analyses: new Map<string, unknown>(),
    /** conversation id -> the orders of that conversation's customer */
    conversations: new Map<string, string[]>(),
    timezone: opts.timezone === undefined ? "Asia/Karachi" : opts.timezone,
    next: 1,
    audits: [] as string[],
    txKinds: [] as string[],
  };
  const repo: PaymentsRepo = {
    order: async (_q, _s, id) => state.orders.get(id) ?? null,
    shopTimezone: async () => state.timezone,
    findByKey: async (_q, _s, key) =>
      [...state.payments.values()].find((p) => p.idempotencyKey === key) ?? null,
    get: async (_q, _s, id) => state.payments.get(id) ?? null,
    listByOrder: async (_q, _s, orderId) =>
      [...state.payments.values()].filter((p) => p.orderId === orderId),
    insert: async (_q, _s, p) => {
      const row: PaymentRow = {
        id: `00000000-0000-4000-8000-${String(state.next++).padStart(12, "0")}`,
        orderId: p.orderId,
        methodKey: p.methodKey,
        providerKey: p.providerKey,
        integrationAccountId: p.integrationAccountId,
        amountMinor: p.amountMinor,
        currency: p.currency,
        status: "pending",
        verificationLevel: "none",
        referenceClaimed: null,
        claimedAmountMinor: null,
        claimedPaidAt: null,
        proofMediaId: null,
        proofFlags: [],
        proofReceivedAt: null,
        statusReason: null,
        refundedMinor: 0,
        confirmedBy: null,
        confirmedAt: null,
        expiresAt: p.expiresAt === null ? null : p.expiresAt.toISOString(),
        version: 1,
        idempotencyKey: p.idempotencyKey,
        createdAt: NOW.toISOString(),
        paymentLinkUrl: null,
        externalPaymentId: null,
      };
      state.payments.set(row.id, row);
      return row;
    },
    referenceSeen: async (_q, _s, reference, exclude) =>
      [...state.payments.values()].some(
        (p) =>
          p.id !== exclude &&
          p.referenceClaimed !== null &&
          p.referenceClaimed.toLowerCase() === reference.toLowerCase(),
      ),
    mediaAnalysis: async (_q, _s, mediaId) => state.analyses.get(mediaId) ?? null,
    recordProof: async (_q, _s, id, w) => {
      const p = state.payments.get(id);
      if (!p || p.version !== w.version || p.status !== w.fromStatus) return null;
      const n: PaymentRow = {
        ...p,
        status: w.toStatus,
        verificationLevel: w.level,
        referenceClaimed: w.reference,
        claimedAmountMinor: w.claimedAmountMinor,
        claimedPaidAt: w.claimedPaidAt === null ? null : w.claimedPaidAt.toISOString(),
        proofMediaId: w.proofMediaId ?? p.proofMediaId,
        proofFlags: [...w.flags],
        proofReceivedAt: w.now.toISOString(),
        version: p.version + 1,
      };
      state.payments.set(id, n);
      return n;
    },
    findByExternal: async (_q, _s, providerKey, externalId) =>
      [...state.payments.values()].find(
        (p) => p.providerKey === providerKey && p.externalPaymentId === externalId,
      ) ?? null,
    setLink: async (_q, _s, id, w) => {
      const p = state.payments.get(id);
      if (!p || p.version !== w.version || p.status !== "pending" || p.paymentLinkUrl !== null)
        return null;
      const n: PaymentRow = {
        ...p,
        paymentLinkUrl: w.linkUrl,
        externalPaymentId: w.externalPaymentId,
        expiresAt: w.expiresAt === null ? p.expiresAt : w.expiresAt.toISOString(),
        version: p.version + 1,
      };
      state.payments.set(id, n);
      return n;
    },
    transition: async (_q, _s, id, w) => {
      const p = state.payments.get(id);
      if (!p || p.version !== w.version || p.status !== w.from) return null;
      const n: PaymentRow = {
        ...p,
        status: w.to,
        verificationLevel: w.level,
        statusReason: w.reason,
        version: p.version + 1,
        confirmedAt: w.to === "confirmed" ? NOW.toISOString() : p.confirmedAt,
      };
      state.payments.set(id, n);
      return n;
    },
    awaitingProofForConversation: async (_q, _s, conversationId) =>
      (state.conversations.get(conversationId) ?? [])
        .flatMap((orderId) =>
          [...state.payments.values()].filter(
            (p) =>
              p.orderId === orderId &&
              p.methodKey === "manual_wallet" &&
              (p.status === "pending" || p.status === "awaiting_review"),
          ),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 3),
    dueForExpiry: async (_q, _s, now, limit) =>
      [...state.payments.values()]
        .filter(
          (p) =>
            p.expiresAt !== null &&
            Date.parse(p.expiresAt) <= now.getTime() &&
            ["pending", "awaiting_review", "authorized"].includes(p.status),
        )
        .sort((a, b) => Date.parse(a.expiresAt as string) - Date.parse(b.expiresAt as string))
        .slice(0, limit),
  };
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("audit_logs"))
        state.audits.push(
          String((values ?? []).find((v) => typeof v === "string" && /^payment\.[a-z_]+$/.test(v))),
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
    inUserTx: () => {
      throw new Error("not used");
    },
    inAgentTx: () => {
      throw new Error("not used");
    },
  };
  return { repo, tx, state };
}

/** Puts a payment in the fake in a given state. */
export function seedPayment(
  state: ReturnType<typeof makeFake>["state"],
  over: Partial<PaymentRow> = {},
): PaymentRow {
  const id = `00000000-0000-4000-8000-${String(state.next++).padStart(12, "0")}`;
  const row: PaymentRow = {
    id,
    orderId: ORDER,
    methodKey: "manual_wallet",
    providerKey: "easypaisa",
    integrationAccountId: null,
    amountMinor: 5300,
    currency: "PKR",
    status: "pending",
    verificationLevel: "none",
    referenceClaimed: null,
    claimedAmountMinor: null,
    claimedPaidAt: null,
    proofMediaId: null,
    proofFlags: [],
    proofReceivedAt: null,
    statusReason: null,
    refundedMinor: 0,
    confirmedBy: null,
    confirmedAt: null,
    expiresAt: new Date(NOW.getTime() + 24 * 3_600_000).toISOString(),
    version: 1,
    idempotencyKey: `seed-${id}`,
    createdAt: NOW.toISOString(),
    paymentLinkUrl: null,
    externalPaymentId: null,
    ...over,
  };
  state.payments.set(id, row);
  return row;
}
