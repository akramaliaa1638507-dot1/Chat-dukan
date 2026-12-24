import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  acceptanceResponseSchema,
  cancelOrderRequestSchema,
  createOrderRequestSchema,
  createOrderResponseSchema,
  orderSchema,
  orderVersionRequestSchema,
  submitOrderResponseSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { OrderAcceptanceService, OrderView, OrdersService } from "../modules/orders/index.js";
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

const orderOut = (o: OrderView) =>
  orderSchema.parse({
    id: o.id,
    order_number: o.orderNumber,
    status: o.status,
    currency: o.currency,
    customer_id: o.customerId,
    version: o.version,
    placed_by_type: o.placedByType,
    created_at: o.createdAt,
    subtotal_minor: o.subtotalMinor,
    discount_minor: o.discountMinor,
    delivery_fee_minor: o.deliveryFeeMinor,
    tax_minor: o.taxMinor,
    total_minor: o.totalMinor,
    shipping_address: o.shippingAddress,
    customer_snapshot: o.customerSnapshot,
    items: o.items.map((i) => ({
      variant_id: i.variantId,
      product_name: i.productName,
      variant_name: i.variantName,
      sku: i.sku,
      unit_price_minor: i.unitPriceMinor,
      quantity: i.quantity,
      line_total_minor: i.lineTotalMinor,
    })),
  });

/**
 * Mounted at /v1/shops/:shopId/orders (phase 102, old name 35 part 3). The merchant path of an order: create a draft, read it, send it to the customer,
 * approve, cancel. The shop and the person come from the verified membership, never from the URL or the body; the permission of each route is
 * `orders.create`, `orders.read`, `orders.approve`, `orders.cancel`, and the database checks them again. The customer's own confirmation is NOT a route
 * here: it comes from the channel (WhatsApp or web chat) through the worker, a later phase. There is no list route yet.
 */
export function ordersRouter(
  identity: IdentityStore,
  orders: OrdersService,
  acceptance: OrderAcceptanceService,
  limits: { shop: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const orderId = (req: Request): string => {
    const id = req.params["orderId"];
    if (typeof id !== "string" || !UUID.test(id))
      throw new HttpError(404, "order_not_found", "Order not found");
    return id;
  };

  router.post("/", requireShop(identity, "orders.create"), limits.shop, async (req, res) => {
    const b = parse(createOrderRequestSchema, req.body);
    const out = await orders.createDraft(
      getAuth(req).userId,
      shopOf(req),
      {
        customerId: b.customer_id,
        idempotencyKey: b.idempotency_key,
        lines: b.lines.map((l) => ({ variantId: l.variant_id, quantity: l.quantity })),
        ...(b.address_id !== undefined ? { addressId: b.address_id } : {}),
        ...(b.pickup !== undefined ? { pickup: b.pickup } : {}),
        ...(b.discount_minor !== undefined ? { discountMinor: b.discount_minor } : {}),
        ...(b.delivery_fee_minor !== undefined ? { deliveryFeeMinor: b.delivery_fee_minor } : {}),
        ...(b.source_channel_key !== undefined ? { sourceChannelKey: b.source_channel_key } : {}),
      },
      req.requestId,
    );
    res
      .status(out.created ? 201 : 200)
      .json(createOrderResponseSchema.parse({ order: orderOut(out.order), created: out.created }));
  });

  router.get("/:orderId", requireShop(identity, "orders.read"), limits.shop, async (req, res) => {
    res.json(orderOut(await orders.get(getAuth(req).userId, shopOf(req), orderId(req))));
  });

  router.post(
    "/:orderId/submit",
    requireShop(identity, "orders.create"),
    limits.shop,
    async (req, res) => {
      const id = orderId(req);
      const b = parse(orderVersionRequestSchema, req.body);
      const r = await orders.submitForConfirmation(
        getAuth(req).userId,
        shopOf(req),
        id,
        { expectedVersion: b.expected_version },
        req.requestId,
      );
      res.json(
        submitOrderResponseSchema.parse({
          order: orderOut(r.order),
          price_changed: r.priceChanged,
          confirmation_path: r.confirmationPath,
        }),
      );
    },
  );

  router.post(
    "/:orderId/approve",
    requireShop(identity, "orders.approve"),
    limits.shop,
    async (req, res) => {
      const id = orderId(req);
      const b = parse(orderVersionRequestSchema, req.body);
      const r = await acceptance.approve(
        getAuth(req).userId,
        getShop(req).id,
        id,
        { expectedVersion: b.expected_version },
        req.requestId,
      );
      res.json(
        acceptanceResponseSchema.parse({ order: orderOut(r.order), held_lines: r.heldLines }),
      );
    },
  );

  router.post(
    "/:orderId/cancel",
    requireShop(identity, "orders.cancel"),
    limits.shop,
    async (req, res) => {
      const id = orderId(req);
      const b = parse(cancelOrderRequestSchema, req.body);
      const r = await acceptance.cancel(
        { kind: "merchant", userId: getAuth(req).userId },
        getShop(req).id,
        id,
        { expectedVersion: b.expected_version, reason: b.reason },
        req.requestId,
      );
      res.json(
        acceptanceResponseSchema.parse({ order: orderOut(r.order), held_lines: r.heldLines }),
      );
    },
  );

  return router;
}
