import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  approveRefundRequestSchema,
  completeRefundRequestSchema,
  completeRefundResponseSchema,
  failRefundRequestSchema,
  listRefundsQuerySchema,
  listRefundsResponseSchema,
  openRefundRequestSchema,
  openRefundResponseSchema,
  refundSchema,
  rejectRefundRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { RefundView, RefundsService } from "../modules/refunds/index.js";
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
 * Mounted at /v1/shops/:shopId/refunds (phase 114, old name 38 part 5). The merchant path of a refund: open a request for a paid payment, list and read, approve,
 * reject, record that the money went back, mark a failure. The shop and the person come from the verified membership, never from the URL or the body.
 * Reading needs `payments.read`; every change needs `refunds.approve`; the database checks both again. The AI has no route here (it opens requests through the
 * backend), nothing here names a status, a mode, a currency or an order, and no route moves money: `complete` only records the merchant's own statement.
 */
export function refundsRouter(
  identity: IdentityStore,
  refunds: RefundsService,
  limits: { shop: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const refundId = (req: Request): string => {
    const id = req.params["refundId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "refund_not_found", "Refund not found");
    return id;
  };
  const merchant = (req: Request) => ({ kind: "merchant" as const, userId: getAuth(req).userId });

  router.post("/", requireShop(identity, "refunds.approve"), limits.shop, async (req, res) => {
    const b = parse(openRefundRequestSchema, req.body);
    const out = await refunds.open(
      merchant(req),
      getShop(req).id,
      b.payment_id,
      {
        amountMinor: b.amount_minor,
        reasonCode: b.reason_code,
        idempotencyKey: b.idempotency_key,
        ...(b.return_id !== undefined ? { returnId: b.return_id } : {}),
      },
      req.requestId,
    );
    res
      .status(out.created ? 201 : 200)
      .json(
        openRefundResponseSchema.parse({ refund: refundOut(out.refund), created: out.created }),
      );
  });

  router.get("/", requireShop(identity, "payments.read"), limits.shop, async (req, res) => {
    const q = parse(listRefundsQuerySchema, req.query);
    const list =
      "payment_id" in q
        ? await refunds.listForPayment(getAuth(req).userId, getShop(req).id, q.payment_id)
        : "order_id" in q
          ? await refunds.listForOrder(getAuth(req).userId, getShop(req).id, q.order_id)
          : await refunds.listByStatus(getAuth(req).userId, getShop(req).id, q.status, q.limit);
    res.json(listRefundsResponseSchema.parse({ refunds: list.map(refundOut) }));
  });

  router.get(
    "/:refundId",
    requireShop(identity, "payments.read"),
    limits.shop,
    async (req, res) => {
      res.json(refundOut(await refunds.get(getAuth(req).userId, getShop(req).id, refundId(req))));
    },
  );

  router.post(
    "/:refundId/approve",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = refundId(req);
      const b = parse(approveRefundRequestSchema, req.body);
      res.json(
        refundOut(
          await refunds.approve(
            getAuth(req).userId,
            getShop(req).id,
            id,
            { expectedVersion: b.expected_version },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:refundId/reject",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = refundId(req);
      const b = parse(rejectRefundRequestSchema, req.body);
      res.json(
        refundOut(
          await refunds.reject(
            getAuth(req).userId,
            getShop(req).id,
            id,
            { expectedVersion: b.expected_version, reason: b.reason },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:refundId/complete",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = refundId(req);
      const b = parse(completeRefundRequestSchema, req.body);
      const out = await refunds.complete(
        getAuth(req).userId,
        getShop(req).id,
        id,
        { expectedVersion: b.expected_version, moneyReturned: b.money_returned },
        req.requestId,
      );
      res.json(
        completeRefundResponseSchema.parse({
          refund: refundOut(out.refund),
          payment: { status: out.payment.status, refunded_minor: out.payment.refundedMinor },
        }),
      );
    },
  );

  router.post(
    "/:refundId/fail",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = refundId(req);
      const b = parse(failRefundRequestSchema, req.body);
      res.json(
        refundOut(
          await refunds.fail(
            merchant(req),
            getShop(req).id,
            id,
            { expectedVersion: b.expected_version, reason: b.reason },
            req.requestId,
          ),
        ),
      );
    },
  );

  return router;
}
