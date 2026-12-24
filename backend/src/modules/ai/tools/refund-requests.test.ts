import { describe, expect, it } from "vitest";
import { HttpError } from "../../../problem.js";
import type { Queryable } from "../../../db/pool.js";
import type { RecommendationRow } from "../recommendations/index.js";
import type { RefundView } from "../../refunds/index.js";
import { ToolFailure } from "./executor.js";
import {
  REFUND_REQUEST_LIMITS,
  createRefundRequestTools,
  refundRequestFailure,
  registerRefundRequestTools,
} from "./refund-requests.js";
import { ToolRegistry } from "./registry.js";

// Phase 130: the refund request tool with in-memory stand-ins for the recommendation storage and the refund service. The refund rules themselves are tested with the refund service.
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PAY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REC = "dddddddd-dddd-4ddd-8ddd-dddddddddd01";
const q = { query: async () => ({ rows: [] as never[], rowCount: 0 }) } as Queryable;
const ctx = (limits: Record<string, unknown> = { max_amount_minor: 10000 }) => ({
  q,
  shopId: SHOP,
  agentId: "agent-1",
  runId: "run-1",
  callIndex: 1,
  effectKey: "run-1:1",
  limits,
});

const rec = (over: Partial<RecommendationRow> = {}): RecommendationRow => ({
  id: REC,
  kind: "refund",
  orderId: "o",
  paymentId: PAY,
  deliveryId: null,
  returnId: null,
  currency: "PKR",
  maxRefundableMinor: 5000,
  suggestedAmountMinor: 5000,
  reasonCode: "order_cancelled_after_payment",
  confidence: "high",
  rationale: "r",
  status: "open",
  statusReason: null,
  convertedToId: null,
  decidedAt: null,
  version: 1,
  createdAt: "2026-12-15T10:00:00.000Z",
  ...over,
});

function make(opts: { rec?: RecommendationRow | null; openError?: unknown } = {}) {
  const calls: { by: unknown; shopId: string; paymentId: string; body: unknown }[] = [];
  const byKey = new Map<string, RefundView>();
  const recs = {
    get: async (_q: Queryable, shopId: string, id: string) =>
      opts.rec === undefined ? (shopId === SHOP && id === REC ? rec() : null) : opts.rec,
  };
  const refunds = {
    openIn: async (
      _q: Queryable,
      by: unknown,
      shopId: string,
      paymentId: string,
      body: unknown,
    ) => {
      calls.push({ by, shopId, paymentId, body });
      if (opts.openError) throw opts.openError;
      const b = body as {
        amountMinor: number;
        reasonCode: RefundView["reasonCode"];
        idempotencyKey: string;
      };
      const existing = byKey.get(b.idempotencyKey);
      if (existing) return { refund: existing, created: false };
      const refund: RefundView = {
        id: "00000000-0000-4000-8000-000000000001",
        paymentId,
        orderId: "o",
        returnId: null,
        amountMinor: b.amountMinor,
        currency: "PKR",
        status: "requested",
        mode: "manual",
        reasonCode: b.reasonCode,
        requestedBy: "ai",
        decidedAt: null,
        statusReason: null,
        completedAt: null,
        version: 1,
        createdAt: "2026-12-15T10:05:00.000Z",
      };
      byKey.set(b.idempotencyKey, refund);
      return { refund, created: true };
    },
  };
  const tool = createRefundRequestTools({ recommendations: recs, refunds })[0]!;
  return { tool, calls };
}
const reason = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ToolFailure ? e.message : "other";
  }
};
const run = (
  t: ReturnType<typeof make>["tool"],
  input: unknown,
  limits?: Record<string, unknown>,
) => (t.execute as NonNullable<typeof t.execute>)(ctx(limits), input);

describe("the tool definition", () => {
  it("is a bounded write at the shop scope with named limits, needs refunds.approve and registers cleanly", () => {
    const { tool } = make();
    expect(tool).toMatchObject({
      key: "refund.request_create",
      scope: "shop",
      riskClass: "bounded_write",
      requiredPermission: "refunds.approve",
      idempotency: "run_and_call_index",
    });
    expect([...tool.limits]).toEqual([...REFUND_REQUEST_LIMITS]);
    expect(tool.description?.length ?? 0).toBeGreaterThan(10);
    const registry = new ToolRegistry();
    registerRefundRequestTools(registry);
    expect(registry.get("refund.request_create")?.riskClass).toBe("bounded_write");
  });
  it("its input is only a recommendation id: no amount, no payment, no reason, no status", () => {
    const { tool } = make();
    expect(tool.inputSchema.safeParse({ recommendation_id: REC }).success).toBe(true);
    for (const bad of [
      {},
      { recommendation_id: "x" },
      { recommendation_id: REC, amount_minor: 1 },
      { recommendation_id: REC, payment_id: PAY },
      { recommendation_id: REC, reason_code: "goodwill" },
      { recommendation_id: REC, status: "approved" },
    ]) {
      expect(tool.inputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("making the request", () => {
  it("opens a request in the AI's name with the recommendation's amount, reason and the one key of the payment", async () => {
    const { tool, calls } = make();
    const out = await run(tool, { recommendation_id: REC });
    expect(out).toEqual({
      refund_id: "00000000-0000-4000-8000-000000000001",
      created: true,
      status: "requested",
      amount_minor: 5000,
      currency: "PKR",
      payment_id: PAY,
    });
    expect(calls).toEqual([
      {
        by: { kind: "ai", agentId: "agent-1", runId: "run-1" },
        shopId: SHOP,
        paymentId: PAY,
        body: {
          amountMinor: 5000,
          reasonCode: "order_cancelled_after_payment",
          idempotencyKey: `refund_req:${PAY}`,
        },
      },
    ]);
    expect(tool.outputSchema.safeParse(out).success).toBe(true);
  });
  it("a retried or double fired run gets the request that exists", async () => {
    const { tool } = make();
    await run(tool, { recommendation_id: REC });
    const again = (await run(tool, { recommendation_id: REC })) as {
      created: boolean;
      refund_id: string;
    };
    expect(again.created).toBe(false);
    expect(again.refund_id).toBe("00000000-0000-4000-8000-000000000001");
  });
});

describe("refusals", () => {
  it("no limit on the grant, or a bad one, refuses before anything is read or written", async () => {
    const { tool, calls } = make();
    for (const limits of [
      {},
      { max_amount_minor: 0 },
      { max_amount_minor: -5 },
      { max_amount_minor: 50.5 },
      { max_amount_minor: "9000" },
      { max_amount_minor: null },
      { other: 1 },
    ]) {
      expect(
        await reason(run(tool, { recommendation_id: REC }, limits as Record<string, unknown>)),
        JSON.stringify(limits),
      ).toBe("limit_not_set");
    }
    expect(calls).toEqual([]);
  });
  it("a suggested amount above the shop's limit is refused; the limit itself is allowed", async () => {
    const a = make();
    expect(await reason(run(a.tool, { recommendation_id: REC }, { max_amount_minor: 4999 }))).toBe(
      "over_limit",
    );
    expect(a.calls).toEqual([]);
    const b = make();
    expect(
      (
        (await run(b.tool, { recommendation_id: REC }, { max_amount_minor: 5000 })) as {
          amount_minor: number;
        }
      ).amount_minor,
    ).toBe(5000);
  });
  it("a missing, closed, other kind or payment-less recommendation makes no request", async () => {
    for (const r of [
      null,
      rec({ status: "dismissed" }),
      rec({ status: "converted" }),
      rec({ kind: "restock" }),
      rec({ paymentId: null }),
    ]) {
      const m = make({ rec: r });
      const why = await reason(run(m.tool, { recommendation_id: REC }));
      expect(why, JSON.stringify(r)).toBe(
        r === null ? "recommendation_not_found" : "recommendation_not_open",
      );
      expect(m.calls).toEqual([]);
    }
  });
  it("the refusals of the refund service become short reasons, and anything else stays an error", async () => {
    const cases: [string, string][] = [
      ["ai_refund_limit", "daily_limit"],
      ["payment_not_found", "payment_not_found"],
      ["payment_not_paid", "payment_not_confirmed"],
      ["exceeds_payment", "nothing_to_refund"],
      ["idempotency_conflict", "different_request_exists"],
      ["validation_error", "invalid_request"],
    ];
    for (const [code, expected] of cases) {
      const m = make({ openError: new HttpError(409, code, "x") });
      expect(await reason(run(m.tool, { recommendation_id: REC })), code).toBe(expected);
    }
    const odd = new HttpError(500, "something_else", "x");
    expect(refundRequestFailure(odd)).toBe(odd);
    const plain = new Error("boom");
    expect(refundRequestFailure(plain)).toBe(plain);
  });
});
