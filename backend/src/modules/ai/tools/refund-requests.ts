import { z } from "zod";
import type { TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { RecommendationsRepo } from "../recommendations/index.js";
import { pgRecommendationsRepo } from "../recommendations/index.js";
import { createRefundsService, pgRefundsRepo } from "../../refunds/index.js";
import type { RefundsService } from "../../refunds/index.js";
import { ToolFailure } from "./executor.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 130 (old name 39B, part 1): the REFUND REQUEST tool of the merchant assistant (docs/05 section 8.5, bounded write, level 2, decision D12).
 * `refund.request_create` turns ONE open recommendation of the assistant into a refund REQUEST (status `requested`, requested by `ai`). It moves no money, does not touch the payment,
 * does not tell the customer and does not decide: a person still approves or rejects the request on the Refunds screen (`refunds.approve`), and a database trigger refuses an AI approval.
 * The model supplies only the id of a recommendation. Everything else comes from the stored recommendation (computed by the database in migration 51): the payment, the amount (the suggested
 * one, never the model's), the reason code. The refund service of phase 112 is the one that makes the request (`openIn`, on the one transaction of the call) and applies every refund rule again.
 * Protections, all tested: the grant must carry `max_amount_minor` (set by a person with ai.manage; a missing or bad limit refuses the call) and the suggested amount may not pass it; the
 * recommendation must be open and of this shop; the key `refund_req:<payment id>` and the partial unique index of migration 53 allow one open AI request per payment, so a retried or double
 * fired run gets the request that exists; the refund service caps AI requests per day (`ai_refund_limit`). A refused request never leaves a trace except the tool call record.
 * Dormant until phase 131: a shop cannot grant it yet (it is not in the catalog of grantable tools, and the set-up allows no level 2 and no limits). The worker registers it.
 */
export const REFUND_REQUEST_LIMITS = ["max_amount_minor"] as const;

const requestIn = z.object({ recommendation_id: z.string().uuid() }).strict();
const requestOut = z.object({
  refund_id: z.string(),
  created: z.boolean(),
  status: z.literal("requested"),
  amount_minor: z.number().int().min(1),
  currency: z.string(),
  payment_id: z.string(),
});

/** The refusals of the refund service as short reasons a person can read in the call record; anything else is a plain tool error. */
export function refundRequestFailure(err: unknown): ToolFailure | unknown {
  if (!(err instanceof HttpError)) return err;
  switch (err.code) {
    case "ai_refund_limit":
      return new ToolFailure("daily_limit");
    case "payment_not_found":
      return new ToolFailure("payment_not_found");
    case "payment_not_paid":
      return new ToolFailure("payment_not_confirmed");
    case "exceeds_payment":
      return new ToolFailure("nothing_to_refund");
    case "idempotency_conflict":
      return new ToolFailure("different_request_exists");
    case "validation_error":
      return new ToolFailure("invalid_request");
    default:
      return err;
  }
}

export function createRefundRequestTools(deps: {
  recommendations: Pick<RecommendationsRepo, "get">;
  refunds: Pick<RefundsService, "openIn">;
}): ToolDefinition[] {
  const { recommendations, refunds } = deps;
  return [
    {
      key: "refund.request_create",
      scope: "shop",
      riskClass: "bounded_write",
      limits: REFUND_REQUEST_LIMITS,
      idempotency: "run_and_call_index",
      requiredPermission: "refunds.approve",
      description:
        "Turn one of your open refund recommendations into a refund request for a person to approve. The amount and reason are the recommendation's; nothing is refunded or sent.",
      inputSchema: requestIn,
      outputSchema: requestOut,
      execute: async (ctx, input) => {
        const i = requestIn.parse(input);
        const max = ctx.limits["max_amount_minor"];
        if (typeof max !== "number" || !Number.isInteger(max) || max < 1)
          throw new ToolFailure("limit_not_set");
        const rec = await recommendations.get(ctx.q, ctx.shopId, i.recommendation_id);
        if (!rec) throw new ToolFailure("recommendation_not_found");
        if (rec.status !== "open" || rec.kind !== "refund" || rec.paymentId === null)
          throw new ToolFailure("recommendation_not_open");
        if (rec.suggestedAmountMinor > max) throw new ToolFailure("over_limit");
        try {
          const r = await refunds.openIn(
            ctx.q,
            { kind: "ai", agentId: ctx.agentId, runId: ctx.runId },
            ctx.shopId,
            rec.paymentId,
            {
              amountMinor: rec.suggestedAmountMinor,
              reasonCode: rec.reasonCode,
              idempotencyKey: `refund_req:${rec.paymentId}`,
            },
          );
          return {
            refund_id: r.refund.id,
            created: r.created,
            status: "requested",
            amount_minor: r.refund.amountMinor,
            currency: r.refund.currency,
            payment_id: r.refund.paymentId,
          };
        } catch (err) {
          throw refundRequestFailure(err);
        }
      },
    },
  ];
}

/** The refund service for the tool needs no transaction runner of its own: `openIn` works on the transaction of the call. */
const noTx: TxRunner = {
  inShopTx: () =>
    Promise.reject(new Error("the refund request tool never opens its own transaction")),
  inJobTx: () =>
    Promise.reject(new Error("the refund request tool never opens its own transaction")),
  inAgentTx: () =>
    Promise.reject(new Error("the refund request tool never opens its own transaction")),
  inUserTx: () =>
    Promise.reject(new Error("the refund request tool never opens its own transaction")),
};

/** Registers the tool. Called once at startup of the worker. */
export function registerRefundRequestTools(
  registry: ToolRegistry,
  deps: {
    recommendations: Pick<RecommendationsRepo, "get">;
    refunds: Pick<RefundsService, "openIn">;
  } = {
    recommendations: pgRecommendationsRepo,
    refunds: createRefundsService({ tx: noTx, repo: pgRefundsRepo }),
  },
): void {
  for (const tool of createRefundRequestTools(deps)) registry.register(tool);
}
