import type { Queryable, TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { RefundView, RefundsService } from "../../refunds/index.js";
import type { RecommendationRow, RecommendationsRepo } from "./repo.js";

/**
 * Tests only. An in-memory stand-in for the recommendations repo that mimics what the service relies on (the version and status check of every write, the version bump
 * of the trigger) and a stand-in for `RefundsService.open` that mimics the idempotency key. It does NOT test SQL or the trigger (supabase/tests/ai_recommendation_decisions.sql does).
 */
export const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OTHER_SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02";
export const USER = "11111111-1111-4111-8111-111111111111";
export const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const PAY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const REC = "dddddddd-dddd-4ddd-8ddd-dddddddddd01";
export const REC_OTHER_KIND = "dddddddd-dddd-4ddd-8ddd-dddddddddd02";
export const REC_DISMISSED = "dddddddd-dddd-4ddd-8ddd-dddddddddd03";
export const REC_OTHER_SHOP = "dddddddd-dddd-4ddd-8ddd-dddddddddd04";
export const NOW = "2026-12-15T10:00:00.000Z";

const base = (over: Partial<RecommendationRow> & { id: string }): RecommendationRow => ({
  kind: "refund",
  orderId: ORDER,
  paymentId: PAY,
  deliveryId: null,
  returnId: null,
  currency: "PKR",
  maxRefundableMinor: 5000,
  suggestedAmountMinor: 5000,
  reasonCode: "order_cancelled_after_payment",
  confidence: "high",
  rationale: "The order was cancelled after payment.",
  status: "open",
  statusReason: null,
  convertedToId: null,
  decidedAt: null,
  version: 1,
  createdAt: NOW,
  ...over,
});

export function makeFake() {
  const state = {
    recs: new Map<string, { shopId: string; row: RecommendationRow }>([
      [REC, { shopId: SHOP, row: base({ id: REC }) }],
      [
        REC_OTHER_KIND,
        {
          shopId: SHOP,
          row: base({ id: REC_OTHER_KIND, kind: "restock", orderId: null, paymentId: null }),
        },
      ],
      [
        REC_DISMISSED,
        {
          shopId: SHOP,
          row: base({ id: REC_DISMISSED, status: "dismissed", version: 2, decidedAt: NOW }),
        },
      ],
      [REC_OTHER_SHOP, { shopId: OTHER_SHOP, row: base({ id: REC_OTHER_SHOP }) }],
    ]),
    audits: [] as string[],
    txKinds: [] as string[],
    /** the refund requests made through the stand-in, by key */
    refunds: new Map<string, RefundView>(),
    openCalls: [] as { by: unknown; shopId: string; paymentId: string; body: unknown }[],
    /** make the second step fail once, as if somebody else decided in between */
    failConvertOnce: false,
    nextRefund: 1,
  };
  const repo: RecommendationsRepo = {
    get: async (_q, shopId, id) => {
      const e = state.recs.get(id);
      return e && e.shopId === shopId ? e.row : null;
    },
    list: async (_q, shopId, f) =>
      [...state.recs.values()]
        .filter(
          (e) =>
            e.shopId === shopId &&
            e.row.status === f.status &&
            (f.orderId === undefined || e.row.orderId === f.orderId) &&
            (f.paymentId === undefined || e.row.paymentId === f.paymentId),
        )
        .map((e) => e.row)
        .slice(0, f.limit),
    dismiss: async (_q, shopId, id, w) => {
      const e = state.recs.get(id);
      if (!e || e.shopId !== shopId || e.row.version !== w.version || e.row.status !== "open")
        return null;
      e.row = {
        ...e.row,
        status: "dismissed",
        statusReason: w.reasonCode,
        version: e.row.version + 1,
        decidedAt: NOW,
      };
      return e.row;
    },
    convert: async (_q, shopId, id, w) => {
      const e = state.recs.get(id);
      if (state.failConvertOnce) {
        state.failConvertOnce = false;
        return null;
      }
      if (!e || e.shopId !== shopId || e.row.version !== w.version || e.row.status !== "open")
        return null;
      e.row = {
        ...e.row,
        status: "converted",
        convertedToId: w.refundId,
        version: e.row.version + 1,
        decidedAt: NOW,
      };
      return e.row;
    },
  };
  const q: Queryable = {
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes("audit_logs"))
        state.audits.push(
          String(
            (values ?? []).find(
              (v) => typeof v === "string" && /^ai_recommendation\.[a-z_]+$/.test(v),
            ),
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
    inJobTx: () => {
      throw new Error("not used: a person decides");
    },
    inAgentTx: () => {
      throw new Error("not used: the AI does not decide");
    },
    inUserTx: () => {
      throw new Error("not used");
    },
  };
  const refunds: Pick<RefundsService, "open"> = {
    open: async (by, shopId, paymentId, body) => {
      state.openCalls.push({ by, shopId, paymentId, body });
      const b = body as {
        amountMinor: number;
        reasonCode: RefundView["reasonCode"];
        idempotencyKey: string;
      };
      const existing = state.refunds.get(b.idempotencyKey);
      if (existing) {
        if (existing.amountMinor !== b.amountMinor || existing.reasonCode !== b.reasonCode)
          throw new HttpError(
            409,
            "idempotency_conflict",
            "This key was already used for a different refund",
          );
        return { refund: existing, created: false };
      }
      if (b.amountMinor > 5000)
        throw new HttpError(409, "exceeds_payment", "The refunds would be more than the payment");
      const refund: RefundView = {
        id: `00000000-0000-4000-8000-${String(state.nextRefund++).padStart(12, "0")}`,
        paymentId,
        orderId: ORDER,
        returnId: null,
        amountMinor: b.amountMinor,
        currency: "PKR",
        status: "requested",
        mode: "manual",
        reasonCode: b.reasonCode,
        requestedBy: "merchant",
        decidedAt: null,
        statusReason: null,
        completedAt: null,
        version: 1,
        createdAt: NOW,
      };
      state.refunds.set(b.idempotencyKey, refund);
      return { refund, created: true };
    },
  };
  return { repo, tx, refunds, state };
}
