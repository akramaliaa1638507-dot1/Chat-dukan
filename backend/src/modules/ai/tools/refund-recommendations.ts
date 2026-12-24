import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 123 (old name 39A, part 3): REFUND RECOMMENDATIONS of the merchant assistant (docs/05 section 8.5, draft, level 1).
 *   - `shop.refund_candidates` (read): which confirmed payments of the last days have something left to refund AND a sign that a refund may be due (a cancelled order, a delivery
 *     that failed or came back, an open return). Payment and order ids, the order number, states and amounts: no name, no contact, no message.
 *   - `refund.recommend` (draft): the assistant picks ONE payment from that list and says why. The database (migration 51) validates the payment, computes the most that can still
 *     be refunded and suggests that amount; the model supplies only a reason code, a confidence word and a short advisory text. One open recommendation per payment: a repeated
 *     or retried call returns the one that exists.
 * Nothing here makes a refund, changes a payment, writes to an order, sends a message or decides. A person reads the recommendation (screen and route: phase 124) and may
 * create the refund request themselves. The tools are registered by the worker only; a shop must grant them to its assistant (ai_tool_grants).
 */
export interface RefundCandidate {
  paymentId: string;
  orderId: string;
  orderNumber: number;
  currency: string;
  paymentAmountMinor: number;
  refundableMinor: number;
  orderStatus: string;
  deliveryStatus: string | null;
  returnStatus: string | null;
  hasOpenRefund: boolean;
  hasOpenRecommendation: boolean;
}
export interface RecommendationResult {
  recommendationId: string;
  created: boolean;
  currency: string;
  maxRefundableMinor: number;
  suggestedAmountMinor: number;
}

export interface RefundRecommendationsRepo {
  candidates(q: Queryable, days: number): Promise<RefundCandidate[]>;
  recommend(
    q: Queryable,
    i: {
      paymentId: string;
      reasonCode: string;
      confidence: string;
      rationale: string;
      agentId: string;
      runId: string;
    },
  ): Promise<RecommendationResult>;
}

export const pgRefundRecommendationsRepo: RefundRecommendationsRepo = {
  async candidates(q, days) {
    const { rows } = await q.query<{
      payment_id: string;
      order_id: string;
      order_number: string | number;
      currency: string;
      payment_amount_minor: string | number;
      refundable_minor: string | number;
      order_status: string;
      delivery_status: string | null;
      return_status: string | null;
      has_open_refund: boolean;
      has_open_recommendation: boolean;
    }>(
      "select payment_id, order_id, order_number, currency, payment_amount_minor, refundable_minor, order_status, delivery_status, return_status, has_open_refund, has_open_recommendation from private.ai_refund_candidates($1)",
      [days],
    );
    return rows.map((r) => ({
      paymentId: r.payment_id,
      orderId: r.order_id,
      orderNumber: Number(r.order_number),
      currency: r.currency,
      paymentAmountMinor: Number(r.payment_amount_minor),
      refundableMinor: Number(r.refundable_minor),
      orderStatus: r.order_status,
      deliveryStatus: r.delivery_status,
      returnStatus: r.return_status,
      hasOpenRefund: r.has_open_refund,
      hasOpenRecommendation: r.has_open_recommendation,
    }));
  },
  async recommend(q, i) {
    const { rows } = await q.query<{
      recommendation_id: string;
      created: boolean;
      currency: string;
      max_refundable_minor: string | number;
      suggested_amount_minor: string | number;
    }>(
      "select recommendation_id, created, currency, max_refundable_minor, suggested_amount_minor from private.ai_recommend_refund($1, $2, $3, $4, $5, $6)",
      [i.paymentId, i.reasonCode, i.confidence, i.rationale, i.agentId, i.runId],
    );
    const r = rows[0];
    if (!r) throw new ToolFailure("no_recommendation");
    return {
      recommendationId: r.recommendation_id,
      created: r.created,
      currency: r.currency,
      maxRefundableMinor: Number(r.max_refundable_minor),
      suggestedAmountMinor: Number(r.suggested_amount_minor),
    };
  },
};

/** The refusals of migration 51 as short reasons a model and a person can read in the call record; anything else is a plain tool error. */
export function recommendationFailure(err: unknown): ToolFailure | unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "P0002":
      return new ToolFailure("payment_not_found");
    case "CD135":
      return new ToolFailure("payment_not_confirmed");
    case "CD136":
      return new ToolFailure("nothing_to_refund");
    case "CD137":
      return new ToolFailure("agent_or_run_not_of_shop");
    case "23514":
      return new ToolFailure("invalid_recommendation");
    default:
      return err;
  }
}

export const REFUND_REASON_CODES = [
  "customer_returned_item",
  "item_damaged",
  "wrong_item",
  "item_not_delivered",
  "order_cancelled_after_payment",
  "paid_twice",
  "overpaid",
  "price_dispute",
  "goodwill",
  "other",
] as const;

const days = z.number().int().min(1).max(366).default(30);
const count = z.number().int().min(0);
const candidatesIn = z.object({ days }).strict();
const candidatesOut = z.object({
  days: count,
  candidates: z.array(
    z.object({
      payment_id: z.string(),
      order_id: z.string(),
      order_number: count,
      currency: z.string(),
      payment_amount_minor: count,
      refundable_minor: count,
      order_status: z.string(),
      delivery_status: z.string().nullable(),
      return_status: z.string().nullable(),
      has_open_refund: z.boolean(),
      has_open_recommendation: z.boolean(),
    }),
  ),
});
const recommendIn = z
  .object({
    payment_id: z.string().uuid(),
    reason_code: z.enum(REFUND_REASON_CODES),
    confidence: z.enum(["low", "medium", "high"]),
    rationale: z.string().trim().min(1).max(500),
  })
  .strict();
const recommendOut = z.object({
  recommendation_id: z.string(),
  created: z.boolean(),
  currency: z.string(),
  max_refundable_minor: count,
  suggested_amount_minor: count,
});

export function createRefundRecommendationTools(deps: {
  repo: RefundRecommendationsRepo;
}): ToolDefinition[] {
  const { repo } = deps;
  return [
    {
      key: "shop.refund_candidates",
      scope: "shop",
      riskClass: "read",
      limits: [],
      idempotency: "none_read_only",
      requiredPermission: "payments.read",
      description:
        "Confirmed payments of the last days (default 30) that still have money to refund and a sign a refund may be due: a cancelled order, a failed or returned delivery, an open return.",
      inputSchema: candidatesIn,
      outputSchema: candidatesOut,
      execute: async (ctx, input) => {
        const d = candidatesIn.parse(input).days;
        const rows = await repo.candidates(ctx.q, d);
        return {
          days: d,
          candidates: rows.map((r) => ({
            payment_id: r.paymentId,
            order_id: r.orderId,
            order_number: r.orderNumber,
            currency: r.currency,
            payment_amount_minor: r.paymentAmountMinor,
            refundable_minor: r.refundableMinor,
            order_status: r.orderStatus,
            delivery_status: r.deliveryStatus,
            return_status: r.returnStatus,
            has_open_refund: r.hasOpenRefund,
            has_open_recommendation: r.hasOpenRecommendation,
          })),
        };
      },
    },
    {
      key: "refund.recommend",
      scope: "shop",
      riskClass: "draft",
      limits: [],
      idempotency: "run_and_call_index",
      requiredPermission: "payments.read",
      description:
        "Recommend a refund for one confirmed payment with a reason code, a confidence and a short reason. The amount is computed by the system; nothing is refunded or sent.",
      inputSchema: recommendIn,
      outputSchema: recommendOut,
      execute: async (ctx, input) => {
        const i = recommendIn.parse(input);
        try {
          const r = await repo.recommend(ctx.q, {
            paymentId: i.payment_id,
            reasonCode: i.reason_code,
            confidence: i.confidence,
            rationale: i.rationale,
            agentId: ctx.agentId,
            runId: ctx.runId,
          });
          return {
            recommendation_id: r.recommendationId,
            created: r.created,
            currency: r.currency,
            max_refundable_minor: r.maxRefundableMinor,
            suggested_amount_minor: r.suggestedAmountMinor,
          };
        } catch (err) {
          throw recommendationFailure(err);
        }
      },
    },
  ];
}

/** Registers the two tools. Called once at startup of the worker. */
export function registerRefundRecommendationTools(
  registry: ToolRegistry,
  repo: RefundRecommendationsRepo = pgRefundRecommendationsRepo,
): void {
  for (const tool of createRefundRecommendationTools({ repo })) registry.register(tool);
}
