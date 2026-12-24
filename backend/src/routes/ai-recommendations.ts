import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  convertRecommendationRequestSchema,
  convertRecommendationResponseSchema,
  dismissRecommendationRequestSchema,
  listRecommendationsQuerySchema,
  listRecommendationsResponseSchema,
  recommendationSchema,
  refundSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type {
  RecommendationView,
  RecommendationsService,
} from "../modules/ai/recommendations/index.js";
import type { RefundView } from "../modules/refunds/index.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parse<T>(
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  value: unknown,
): T {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );
  return r.data;
}

const recommendationOut = (r: RecommendationView) =>
  recommendationSchema.parse({
    id: r.id,
    kind: r.kind,
    order_id: r.orderId,
    payment_id: r.paymentId,
    delivery_id: r.deliveryId,
    return_id: r.returnId,
    currency: r.currency,
    max_refundable_minor: r.maxRefundableMinor,
    suggested_amount_minor: r.suggestedAmountMinor,
    reason_code: r.reasonCode,
    confidence: r.confidence,
    rationale: r.rationale,
    status: r.status,
    status_reason: r.statusReason,
    converted_to_id: r.convertedToId,
    decided_at: r.decidedAt,
    version: r.version,
    created_at: r.createdAt,
  });
const refundOut = (r: RefundView) =>
  refundSchema.parse({
    id: r.id,
    payment_id: r.paymentId,
    order_id: r.orderId,
    return_id: r.returnId,
    amount_minor: r.amountMinor,
    currency: r.currency,
    status: r.status,
    mode: r.mode,
    reason_code: r.reasonCode,
    requested_by: r.requestedBy,
    decided_at: r.decidedAt,
    status_reason: r.statusReason,
    completed_at: r.completedAt,
    version: r.version,
    created_at: r.createdAt,
  });

/**
 * Mounted at /v1/shops/:shopId/ai/recommendations (phase 124, old name 39A part 4a). The refund cases the merchant assistant prepared. Reading needs `payments.read`;
 * dismissing and converting need `refunds.approve` (the database checks it again). The shop and the person come from the verified membership, never from the URL or the
 * body; a recommendation of another shop is a plain 404. A recommendation is advice: a person may only dismiss it or turn it into a refund REQUEST (which still has to
 * be approved on the refund routes). The AI has no route here, nothing names a status, an amount ceiling, a currency or a payment, and no route moves money.
 */
export function aiRecommendationsRouter(
  identity: IdentityStore,
  recommendations: RecommendationsService,
  limits: { shop: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const recommendationId = (req: Request): string => {
    const id = req.params["recommendationId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "recommendation_not_found", "Recommendation not found");
    return id;
  };

  router.get("/", requireShop(identity, "payments.read"), limits.shop, async (req, res) => {
    const q = parse(listRecommendationsQuerySchema, req.query);
    const list = await recommendations.list(getAuth(req).userId, getShop(req).id, {
      status: q.status,
      orderId: q.order_id,
      paymentId: q.payment_id,
      limit: q.limit,
    });
    res.json(
      listRecommendationsResponseSchema.parse({ recommendations: list.map(recommendationOut) }),
    );
  });

  router.get(
    "/:recommendationId",
    requireShop(identity, "payments.read"),
    limits.shop,
    async (req, res) => {
      const id = recommendationId(req);
      res.json(
        recommendationOut(await recommendations.get(getAuth(req).userId, getShop(req).id, id)),
      );
    },
  );

  router.post(
    "/:recommendationId/dismiss",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = recommendationId(req);
      const b = parse(dismissRecommendationRequestSchema, req.body);
      res.json(
        recommendationOut(
          await recommendations.dismiss(
            getAuth(req).userId,
            getShop(req).id,
            id,
            { expectedVersion: b.expected_version, reasonCode: b.reason_code },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:recommendationId/convert",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = recommendationId(req);
      const b = parse(convertRecommendationRequestSchema, req.body);
      const out = await recommendations.convert(
        getAuth(req).userId,
        getShop(req).id,
        id,
        {
          expectedVersion: b.expected_version,
          amountMinor: b.amount_minor,
          reasonCode: b.reason_code,
          idempotencyKey: b.idempotency_key,
        },
        req.requestId,
      );
      res
        .status(out.created ? 201 : 200)
        .json(
          convertRecommendationResponseSchema.parse({
            recommendation: recommendationOut(out.recommendation),
            refund: refundOut(out.refund),
            created: out.created,
          }),
        );
    },
  );

  return router;
}
