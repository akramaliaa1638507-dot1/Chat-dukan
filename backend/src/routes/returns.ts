import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  approveReturnRequestSchema,
  closeReturnRequestSchema,
  listReturnsQuerySchema,
  listReturnsResponseSchema,
  openReturnRequestSchema,
  openReturnResponseSchema,
  receiveReturnRequestSchema,
  rejectReturnRequestSchema,
  returnSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { ReturnView, ReturnsService } from "../modules/returns/index.js";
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

const returnOut = (r: ReturnView) =>
  returnSchema.parse({
    id: r.id,
    order_id: r.orderId,
    status: r.status,
    requested_by: r.requestedBy,
    reason_code: r.reasonCode,
    outcome: r.outcome,
    status_reason: r.statusReason,
    decided_at: r.decidedAt,
    received_at: r.receivedAt,
    closed_at: r.closedAt,
    version: r.version,
    created_at: r.createdAt,
    items: r.items.map((i) => ({ order_item_id: i.orderItemId, quantity: i.quantity })),
  });

/**
 * Mounted at /v1/shops/:shopId/returns (phase 114, old name 38 part 5). The merchant path of a return: open a request for a completed order, list and read,
 * approve, reject, record that the item arrived, close with an outcome. The shop and the person come from the verified membership. Reading needs `orders.read`;
 * every change needs `refunds.approve`; the database checks both again. The AI has no route here, and closing a return moves no money and no stock.
 */
export function returnsRouter(
  identity: IdentityStore,
  returns: ReturnsService,
  limits: { shop: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const returnId = (req: Request): string => {
    const id = req.params["returnId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "return_not_found", "Return not found");
    return id;
  };
  const merchant = (req: Request) => ({ kind: "merchant" as const, userId: getAuth(req).userId });

  router.post("/", requireShop(identity, "refunds.approve"), limits.shop, async (req, res) => {
    const b = parse(openReturnRequestSchema, req.body);
    const out = await returns.open(
      merchant(req),
      getShop(req).id,
      b.order_id,
      {
        reasonCode: b.reason_code,
        idempotencyKey: b.idempotency_key,
        items: b.items.map((i) => ({ orderItemId: i.order_item_id, quantity: i.quantity })),
      },
      req.requestId,
    );
    res
      .status(out.created ? 201 : 200)
      .json(
        openReturnResponseSchema.parse({ return: returnOut(out.return), created: out.created }),
      );
  });

  router.get("/", requireShop(identity, "orders.read"), limits.shop, async (req, res) => {
    const q = parse(listReturnsQuerySchema, req.query);
    res.json(
      listReturnsResponseSchema.parse({
        returns: (await returns.listForOrder(getAuth(req).userId, getShop(req).id, q.order_id)).map(
          returnOut,
        ),
      }),
    );
  });

  router.get("/:returnId", requireShop(identity, "orders.read"), limits.shop, async (req, res) => {
    res.json(returnOut(await returns.get(getAuth(req).userId, getShop(req).id, returnId(req))));
  });

  router.post(
    "/:returnId/approve",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = returnId(req);
      const b = parse(approveReturnRequestSchema, req.body);
      res.json(
        returnOut(
          await returns.approve(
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
    "/:returnId/reject",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = returnId(req);
      const b = parse(rejectReturnRequestSchema, req.body);
      res.json(
        returnOut(
          await returns.reject(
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
    "/:returnId/receive",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = returnId(req);
      const b = parse(receiveReturnRequestSchema, req.body);
      res.json(
        returnOut(
          await returns.receive(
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
    "/:returnId/close",
    requireShop(identity, "refunds.approve"),
    limits.shop,
    async (req, res) => {
      const id = returnId(req);
      const b = parse(closeReturnRequestSchema, req.body);
      res.json(
        returnOut(
          await returns.close(
            merchant(req),
            getShop(req).id,
            id,
            { expectedVersion: b.expected_version, outcome: b.outcome },
            req.requestId,
          ),
        ),
      );
    },
  );

  return router;
}
