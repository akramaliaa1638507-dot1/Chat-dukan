import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  assignDeliveryRequestSchema,
  cancelDeliveryRequestSchema,
  deliveryHistoryResponseSchema,
  deliverySchema,
  failDeliveryRequestSchema,
  listDeliveriesQuerySchema,
  listDeliveriesResponseSchema,
  openDeliveryRequestSchema,
  openDeliveryResponseSchema,
  recordCashRequestSchema,
  recordCashResponseSchema,
  stepDeliveryRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { DeliveriesService, DeliveryView } from "../modules/deliveries/index.js";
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

const deliveryOut = (d: DeliveryView) =>
  deliverySchema.parse({
    id: d.id,
    order_id: d.orderId,
    method: d.method,
    courier_key: d.courierKey,
    assignee_user_id: d.assigneeUserId,
    status: d.status,
    currency: d.currency,
    cod_amount_minor: d.codAmountMinor,
    cod_collected_minor: d.codCollectedMinor,
    cod_collected_at: d.codCollectedAt,
    cod_settled_at: d.codSettledAt,
    failure_reason_code: d.failureReasonCode,
    status_reason: d.statusReason,
    attempts: d.attempts,
    tracking_number: d.trackingNumber,
    version: d.version,
    created_at: d.createdAt,
    updated_at: d.updatedAt,
  });

/**
 * Mounted at /v1/shops/:shopId/deliveries (phase 118, old name 39 part 3b). The merchant path and the rider path of a delivery. The shop and the person come
 * from the verified membership, never from the URL or the body. Reading needs `delivery.read`; opening, assigning, cancelling, returning, settling and the history need
 * `delivery.assign`; the rider's steps (pick up, start transit, record cash, deliver, fail) need `delivery.update`. One permission per route (the isolation
 * guard checks it); owner and admin hold all three, a rider holds read and update. The service tells the two apart the way the database trigger does, a rider moves only his own delivery, and the
 * database checks again. One route per move: the body never names a status. No route for the AI, for a courier's report or for the system.
 */
export function deliveriesRouter(
  identity: IdentityStore,
  deliveries: DeliveriesService,
  limits: { shop: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const deliveryId = (req: Request): string => {
    const id = req.params["deliveryId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "delivery_not_found", "Delivery not found");
    return id;
  };
  const me = (req: Request) => ({ userId: getAuth(req).userId, shopId: getShop(req).id });

  router.post("/", requireShop(identity, "delivery.assign"), limits.shop, async (req, res) => {
    const b = parse(openDeliveryRequestSchema, req.body);
    const out = await deliveries.open(
      { kind: "merchant", userId: getAuth(req).userId },
      getShop(req).id,
      b.order_id,
      {
        method: b.method,
        ...(b.courier_key !== undefined ? { courierKey: b.courier_key } : {}),
        idempotencyKey: b.idempotency_key,
      },
      req.requestId,
    );
    res
      .status(out.created ? 201 : 200)
      .json(
        openDeliveryResponseSchema.parse({
          delivery: deliveryOut(out.delivery),
          created: out.created,
        }),
      );
  });

  router.get("/", requireShop(identity, "delivery.read"), limits.shop, async (req, res) => {
    const q = parse(listDeliveriesQuerySchema, req.query);
    const { userId, shopId } = me(req);
    const list =
      "order_id" in q
        ? await deliveries.listForOrder(userId, shopId, q.order_id)
        : await deliveries.list(userId, shopId, {
            ...(q.status !== undefined ? { status: q.status } : {}),
            ...(q.limit !== undefined ? { limit: q.limit } : {}),
          });
    res.json(listDeliveriesResponseSchema.parse({ deliveries: list.map(deliveryOut) }));
  });

  router.get(
    "/:deliveryId",
    requireShop(identity, "delivery.read"),
    limits.shop,
    async (req, res) => {
      const { userId, shopId } = me(req);
      res.json(deliveryOut(await deliveries.get(userId, shopId, deliveryId(req))));
    },
  );

  router.get(
    "/:deliveryId/history",
    requireShop(identity, "delivery.assign"),
    limits.shop,
    async (req, res) => {
      const { userId, shopId } = me(req);
      const events = await deliveries.history(userId, shopId, deliveryId(req));
      res.json(
        deliveryHistoryResponseSchema.parse({
          events: events.map((e) => ({
            from_status: e.fromStatus,
            to_status: e.toStatus,
            actor_type: e.actorType,
            reason_code: e.reasonCode,
            reason: e.reason,
            created_at: e.createdAt,
          })),
        }),
      );
    },
  );

  router.post(
    "/:deliveryId/assign",
    requireShop(identity, "delivery.assign"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(assignDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.assign(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version, assigneeUserId: b.assignee_user_id },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:deliveryId/pick-up",
    requireShop(identity, "delivery.update"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(stepDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.pickUp(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:deliveryId/start-transit",
    requireShop(identity, "delivery.update"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(stepDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.startTransit(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:deliveryId/record-cash",
    requireShop(identity, "delivery.update"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(recordCashRequestSchema, req.body);
      const { userId, shopId } = me(req);
      const out = await deliveries.recordCash(
        userId,
        shopId,
        id,
        { expectedVersion: b.expected_version, collectedMinor: b.collected_minor },
        req.requestId,
      );
      res.json(
        recordCashResponseSchema.parse({
          delivery: deliveryOut(out.delivery),
          cash: {
            due_minor: out.cash.dueMinor,
            collected_minor: out.cash.collectedMinor,
            matches: out.cash.matches,
            short_minor: out.cash.shortMinor,
            over_minor: out.cash.overMinor,
          },
        }),
      );
    },
  );

  router.post(
    "/:deliveryId/deliver",
    requireShop(identity, "delivery.update"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(stepDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.deliver(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:deliveryId/fail",
    requireShop(identity, "delivery.update"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(failDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.fail(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version, reasonCode: b.reason_code },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:deliveryId/return",
    requireShop(identity, "delivery.assign"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(stepDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.returnBack(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:deliveryId/cancel",
    requireShop(identity, "delivery.assign"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(cancelDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.cancel(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version, reason: b.reason },
            req.requestId,
          ),
        ),
      );
    },
  );

  router.post(
    "/:deliveryId/settle",
    requireShop(identity, "delivery.assign"),
    limits.shop,
    async (req, res) => {
      const id = deliveryId(req);
      const b = parse(stepDeliveryRequestSchema, req.body);
      const { userId, shopId } = me(req);
      res.json(
        deliveryOut(
          await deliveries.settle(
            userId,
            shopId,
            id,
            { expectedVersion: b.expected_version },
            req.requestId,
          ),
        ),
      );
    },
  );

  return router;
}
