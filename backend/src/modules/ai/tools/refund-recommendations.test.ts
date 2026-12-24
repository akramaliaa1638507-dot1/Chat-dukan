import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import { ToolRegistry, validateToolDefinition } from "./registry.js";
import {
  createRefundRecommendationTools,
  pgRefundRecommendationsRepo,
  recommendationFailure,
  registerRefundRecommendationTools,
} from "./refund-recommendations.js";
import type { RefundRecommendationsRepo } from "./refund-recommendations.js";

// Phase 123: the two refund tools with a fake repo. The SQL they call is migration 51 (supabase/tests/ai_recommendations.sql, not run yet).
const PAY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ctx = {
  q: {} as Queryable,
  shopId: "s",
  agentId: "agent-1",
  runId: "run-1",
  callIndex: 1,
  effectKey: "run-1:1",
  limits: {},
};
const fake = (): RefundRecommendationsRepo & { seen: unknown[] } => {
  const seen: unknown[] = [];
  return {
    seen,
    candidates: async (_q, d) => {
      seen.push(["candidates", d]);
      return [
        {
          paymentId: PAY,
          orderId: "o1",
          orderNumber: 12,
          currency: "PKR",
          paymentAmountMinor: 5000,
          refundableMinor: 5000,
          orderStatus: "cancelled",
          deliveryStatus: null,
          returnStatus: null,
          hasOpenRefund: false,
          hasOpenRecommendation: false,
        },
      ];
    },
    recommend: async (_q, i) => {
      seen.push(["recommend", i]);
      return {
        recommendationId: "rec-1",
        created: true,
        currency: "PKR",
        maxRefundableMinor: 5000,
        suggestedAmountMinor: 5000,
      };
    },
  };
};
const tool = (repo: RefundRecommendationsRepo, key: string) => {
  const t = createRefundRecommendationTools({ repo }).find((x) => x.key === key);
  if (!t?.execute) throw new Error("no tool " + key);
  return t;
};
const good = {
  payment_id: PAY,
  reason_code: "order_cancelled_after_payment",
  confidence: "high",
  rationale: "The order was cancelled after the customer paid.",
};

describe("the tools as definitions", () => {
  it("a read tool and a draft tool that pass the registry rules and need payments.read", () => {
    const tools = createRefundRecommendationTools({ repo: fake() });
    expect(tools.map((t) => `${t.key}:${t.riskClass}`).sort()).toEqual([
      "refund.recommend:draft",
      "shop.refund_candidates:read",
    ]);
    for (const t of tools) {
      expect(() => validateToolDefinition(t), t.key).not.toThrow();
      expect(t.requiredPermission).toBe("payments.read");
      expect(t.limits).toEqual([]);
    }
    expect(tools.find((t) => t.key === "refund.recommend")?.idempotency).toBe("run_and_call_index");
  });
  it("registers once; twice is refused", () => {
    const r = new ToolRegistry();
    registerRefundRecommendationTools(r, fake());
    expect(r.list()).toHaveLength(2);
    expect(() => registerRefundRecommendationTools(r, fake())).toThrow();
  });
  it("the recommend input has only a payment id, a reason code, a confidence and a short text: no amount, no order, no status, no shop", () => {
    const t = tool(fake(), "refund.recommend");
    expect(t.inputSchema.safeParse(good).success).toBe(true);
    for (const bad of [
      { ...good, amount_minor: 100 },
      { ...good, suggested_amount_minor: 100 },
      { ...good, order_id: "x" },
      { ...good, status: "open" },
      { ...good, shop_id: "x" },
      { ...good, payment_id: "nope" },
      { ...good, reason_code: "because" },
      { ...good, confidence: "certain" },
      { ...good, rationale: "" },
      { ...good, rationale: "x".repeat(501) },
      { payment_id: PAY },
    ])
      expect(t.inputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});

describe("what they do", () => {
  it("the candidates tool passes the period and answers with ids, number, states and amounts only", async () => {
    const f = fake();
    const t = tool(f, "shop.refund_candidates");
    const out = t.outputSchema.parse(await t.execute!(ctx, t.inputSchema.parse({}))) as {
      days: number;
      candidates: Record<string, unknown>[];
    };
    expect(f.seen).toEqual([["candidates", 30]]);
    expect(out.candidates[0]).toEqual({
      payment_id: PAY,
      order_id: "o1",
      order_number: 12,
      currency: "PKR",
      payment_amount_minor: 5000,
      refundable_minor: 5000,
      order_status: "cancelled",
      delivery_status: null,
      return_status: null,
      has_open_refund: false,
      has_open_recommendation: false,
    });
    expect(JSON.stringify(out)).not.toMatch(/name|phone|address|email/i);
  });
  it("recommend sends the agent and the run of the call (never from the model) and returns the amounts the database computed", async () => {
    const f = fake();
    const t = tool(f, "refund.recommend");
    const out = t.outputSchema.parse(await t.execute!(ctx, t.inputSchema.parse(good)));
    expect(out).toEqual({
      recommendation_id: "rec-1",
      created: true,
      currency: "PKR",
      max_refundable_minor: 5000,
      suggested_amount_minor: 5000,
    });
    expect(f.seen).toEqual([
      [
        "recommend",
        {
          paymentId: PAY,
          reasonCode: "order_cancelled_after_payment",
          confidence: "high",
          rationale: good.rationale,
          agentId: "agent-1",
          runId: "run-1",
        },
      ],
    ]);
  });
  it("refusals of the database become short reasons", () => {
    const reason = (code: string) => (recommendationFailure({ code }) as ToolFailure).reason;
    expect(reason("P0002")).toBe("payment_not_found");
    expect(reason("CD135")).toBe("payment_not_confirmed");
    expect(reason("CD136")).toBe("nothing_to_refund");
    expect(reason("CD137")).toBe("agent_or_run_not_of_shop");
    expect(reason("23514")).toBe("invalid_recommendation");
    const other = new Error("db down");
    expect(recommendationFailure(other)).toBe(other);
  });
  it("a refusal from the repo reaches the executor as a ToolFailure", async () => {
    const f = fake();
    f.recommend = async () => {
      throw Object.assign(new Error("x"), { code: "CD135" });
    };
    await expect(tool(f, "refund.recommend").execute!(ctx, good)).rejects.toBeInstanceOf(
      ToolFailure,
    );
  });
});

describe("the real repo and the wiring", () => {
  it("calls only the two functions of migration 51 with bound values, and turns text numbers into numbers", async () => {
    const seen: { sql: string; values: unknown[] }[] = [];
    const db: Queryable = {
      query: async (sql: string, values?: unknown[]) => {
        seen.push({ sql, values: values ?? [] });
        return {
          rows: [
            {
              recommendation_id: "r",
              created: false,
              currency: "PKR",
              max_refundable_minor: "900",
              suggested_amount_minor: "900",
            },
          ] as never[],
          rowCount: 1,
        };
      },
    };
    expect(
      await pgRefundRecommendationsRepo.recommend(db, {
        paymentId: PAY,
        reasonCode: "other",
        confidence: "low",
        rationale: "x",
        agentId: "a",
        runId: "r",
      }),
    ).toEqual({
      recommendationId: "r",
      created: false,
      currency: "PKR",
      maxRefundableMinor: 900,
      suggestedAmountMinor: 900,
    });
    expect(seen[0]?.values).toEqual([PAY, "other", "low", "x", "a", "r"]);
    const src = readFileSync(
      new URL("./refund-recommendations.ts", import.meta.url),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    const sqls = [...src.matchAll(/"(select [^"]*)"/g)].map((m) => m[1] as string);
    expect(sqls).toHaveLength(2);
    for (const s of sqls)
      expect(s).toMatch(/from private\.ai_(refund_candidates|recommend_refund)\(/);
    expect(src).not.toMatch(/public\./);
    expect(src).not.toMatch(/\b(insert|update|delete)\b\s+(into|from|public)/i);
  });
  it("the worker registers them and the API does not; nothing here calls a refund, payment or order service", () => {
    expect(readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8")).toContain(
      "registerRefundRecommendationTools(toolRegistry);",
    );
    expect(readFileSync(new URL("../../../server.ts", import.meta.url), "utf8")).not.toContain(
      "registerRefundRecommendationTools",
    );
    const src = readFileSync(
      new URL("./refund-recommendations.ts", import.meta.url),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(src).not.toMatch(
      /refunds\/service|RefundsService|PaymentsService|OrdersService|outbox/i,
    );
  });
});
