import { z } from "zod";
import { refundSchema } from "../refunds/api.js";
import { REFUND_REASONS } from "../refunds/states.js";

/**
 * Phase 124 (old name 39A, part 4a): the shape of the API for the refund RECOMMENDATIONS of the merchant AI (`/v1/shops/:shopId/ai/recommendations`).
 * Snake case on the wire. Requests are STRICT: a status, an amount ceiling, a currency, a payment, a person or a shop in a body is a 422, never ignored.
 * A recommendation is advice a person reads: the amounts in it were computed by the database, the `rationale` is the assistant's own words and the backend never
 * uses it to decide anything. A person may only DISMISS it or CONVERT it into a refund REQUEST; both need `refunds.approve`. Nothing here moves money.
 */
export const RECOMMENDATION_KINDS = ["refund", "payment_hint", "restock", "other"] as const;
export const RECOMMENDATION_STATUSES = ["open", "dismissed", "converted", "expired"] as const;
export const RECOMMENDATION_CONFIDENCES = ["low", "medium", "high"] as const;
/** Why a person said no. A code, never free text (it is stored with the decision). */
export const RECOMMENDATION_DISMISS_REASONS = [
  "not_needed",
  "already_handled",
  "advice_wrong",
  "other",
] as const;
export type RecommendationKind = (typeof RECOMMENDATION_KINDS)[number];
export type RecommendationStatus = (typeof RECOMMENDATION_STATUSES)[number];
export type RecommendationDismissReason = (typeof RECOMMENDATION_DISMISS_REASONS)[number];

const uuid = z.string().uuid();
const version = z.number().int().min(1);

/** The list asks for the open ones by default; it may narrow to one order or one payment (the order card and the refund queue). */
export const listRecommendationsQuerySchema = z
  .object({
    status: z.enum(RECOMMENDATION_STATUSES).optional(),
    order_id: uuid.optional(),
    payment_id: uuid.optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type ListRecommendationsQuery = z.infer<typeof listRecommendationsQuerySchema>;

export const dismissRecommendationRequestSchema = z
  .object({
    expected_version: version,
    reason_code: z.enum(RECOMMENDATION_DISMISS_REASONS).optional(),
  })
  .strict();

/**
 * The person turns a recommendation into a refund REQUEST. The amount defaults to the suggested one and may be lower, never higher than what the recommendation
 * allowed; the reason defaults to the recommendation's. The key is made by the screen for this click and stays the same on a retry, so a retry never makes a
 * second request.
 */
export const convertRecommendationRequestSchema = z
  .object({
    expected_version: version,
    amount_minor: z.number().int().min(1).max(10_000_000_000).optional(),
    reason_code: z.enum(REFUND_REASONS).optional(),
    idempotency_key: z.string().min(8).max(100),
  })
  .strict();
export type ConvertRecommendationRequest = z.infer<typeof convertRecommendationRequestSchema>;

export const recommendationSchema = z.object({
  id: uuid,
  kind: z.enum(RECOMMENDATION_KINDS),
  order_id: uuid.nullable(),
  payment_id: uuid.nullable(),
  delivery_id: uuid.nullable(),
  return_id: uuid.nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  max_refundable_minor: z.number().int().min(1),
  suggested_amount_minor: z.number().int().min(1),
  reason_code: z.enum(REFUND_REASONS),
  confidence: z.enum(RECOMMENDATION_CONFIDENCES),
  /** The assistant's own words. Show it as "the assistant says"; it decides nothing. */
  rationale: z.string(),
  status: z.enum(RECOMMENDATION_STATUSES),
  status_reason: z.string().nullable(),
  converted_to_id: uuid.nullable(),
  decided_at: z.string().nullable(),
  version,
  created_at: z.string(),
});
export type RecommendationResponse = z.infer<typeof recommendationSchema>;
export const listRecommendationsResponseSchema = z.object({
  recommendations: z.array(recommendationSchema),
});
export const convertRecommendationResponseSchema = z.object({
  recommendation: recommendationSchema,
  refund: refundSchema,
  created: z.boolean(),
});
