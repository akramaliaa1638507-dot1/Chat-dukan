import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  cancelPaymentRequestSchema,
  createPaymentLinkRequestSchema,
  listPaymentsQuerySchema,
  listPaymentsResponseSchema,
  openPaymentRequestSchema,
  openPaymentResponseSchema,
  paymentSchema,
  reviewPaymentRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type {
  PaymentGatewayService,
  PaymentView,
  PaymentsService,
} from "../modules/payments/index.js";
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

const paymentOut = (p: PaymentView) =>
  paymentSchema.parse({
    id: p.id,
    order_id: p.orderId,
    method_key: p.methodKey,
    provider_key: p.providerKey,
    amount_minor: p.amountMinor,
    currency: p.currency,
    status: p.status,
    verification_level: p.verificationLevel,
    reference_claimed: p.referenceClaimed,
    claimed_amount_minor: p.claimedAmountMinor,
    claimed_paid_at: p.claimedPaidAt,
    proof_flags: p.proofFlags,
    proof_received_at: p.proofReceivedAt,
    has_proof_picture: p.hasProofPicture,
    status_reason: p.statusReason,
    refunded_minor: p.refundedMinor,
    confirmed_at: p.confirmedAt,
    expires_at: p.expiresAt,
    payment_link_url: p.paymentLinkUrl,
    version: p.version,
    created_at: p.createdAt,
  });

/**
 * Mounted at /v1/shops/:shopId/payments (phase 106, old name 36 part 4). The merchant path of a payment: open one for an accepted order, list the payments
 * of an order, read one, confirm or reject a proof, cancel. The shop and the person come from the verified membership, never from the URL or the body;
 * the permission of each route is `payments.read` or `payments.review`, and the database checks them again. A customer's proof is NOT a route here (it
 * comes from the channel through the worker, a later phase), and nothing here lets a caller name a status, a level or an amount.
 */
export function paymentsRouter(
  identity: IdentityStore,
  payments: PaymentsService,
  gateway: PaymentGatewayService,
  limits: { shop: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const paymentId = (req: Request): string => {
    const id = req.params["paymentId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "payment_not_found", "Payment not found");
    return id;
  };

  router.post("/", requireShop(identity, "payments.review"), limits.shop, async (req, res) => {
    const b = parse(openPaymentRequestSchema, req.body);
    const out = await payments.open(
      { kind: "merchant", userId: getAuth(req).userId },
      getShop(req).id,
      b.order_id,
      {
        methodKey: b.method_key,
        idempotencyKey: b.idempotency_key,
        ...(b.provider_key !== undefined ? { providerKey: b.provider_key } : {}),
        ...(b.integration_account_id !== undefined
          ? { integrationAccountId: b.integration_account_id }
          : {}),
      },
      req.requestId,
    );
    res
      .status(out.created ? 201 : 200)
      .json(
        openPaymentResponseSchema.parse({ payment: paymentOut(out.payment), created: out.created }),
      );
  });

  router.get("/", requireShop(identity, "payments.read"), limits.shop, async (req, res) => {
    const q = parse(listPaymentsQuerySchema, req.query);
    res.json(
      listPaymentsResponseSchema.parse({
        payments: (
          await payments.listForOrder(getAuth(req).userId, getShop(req).id, q.order_id)
        ).map(paymentOut),
      }),
    );
  });

  router.get(
    "/:paymentId",
    requireShop(identity, "payments.read"),
    limits.shop,
    async (req, res) => {
      res.json(paymentOut(await payments.get(getAuth(req).userId, shopOf(req).id, paymentId(req))));
    },
  );

  router.post(
    "/:paymentId/review",
    requireShop(identity, "payments.review"),
    limits.shop,
    async (req, res) => {
      const id = paymentId(req);
      const b = parse(reviewPaymentRequestSchema, req.body);
      const body =
        b.decision === "confirm"
          ? {
              decision: "confirm",
              expectedVersion: b.expected_version,
              ...(b.acknowledge_flags !== undefined
                ? { acknowledgeFlags: b.acknowledge_flags }
                : {}),
            }
          : { decision: "reject", expectedVersion: b.expected_version, reason: b.reason };
      res.json(
        paymentOut(
          await payments.review(getAuth(req).userId, getShop(req).id, id, body, req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:paymentId/cancel",
    requireShop(identity, "payments.review"),
    limits.shop,
    async (req, res) => {
      const id = paymentId(req);
      const b = parse(cancelPaymentRequestSchema, req.body);
      res.json(
        paymentOut(
          await payments.cancel(
            { kind: "merchant", userId: getAuth(req).userId },
            getShop(req).id,
            id,
            { expectedVersion: b.expected_version, reason: b.reason },
            req.requestId,
          ),
        ),
      );
    },
  );

  // Phase 107: the checkout link of a link payment is asked from the merchant's own gateway account (the framework; the first real gateway is phase 108).
  router.post(
    "/:paymentId/link",
    requireShop(identity, "payments.review"),
    limits.shop,
    async (req, res) => {
      const id = paymentId(req);
      const b = parse(createPaymentLinkRequestSchema, req.body ?? {});
      res.json(
        paymentOut(
          await gateway.createLink(
            { kind: "merchant", userId: getAuth(req).userId },
            getShop(req).id,
            id,
            b.expected_version !== undefined ? { expectedVersion: b.expected_version } : {},
            req.requestId,
          ),
        ),
      );
    },
  );

  return router;
}
