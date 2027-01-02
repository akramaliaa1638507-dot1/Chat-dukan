import { z } from "zod";
import { ORDER_STATUSES } from "./states.js";

/**
 * Phase 102: the shape of the order API of a shop (`/v1/shops/:shopId/orders`). Snake case on the wire. Requests are STRICT: a price, a total, a status,
 * a shop or a person in a body is a 422, never ignored. The prices come from the catalog; the shop and the person come from the signed-in membership.
 */
const uuid = z.string().uuid();

export const createOrderRequestSchema = z.object({
  customer_id: uuid,
  idempotency_key: z.string().min(8).max(100),
  lines: z.array(z.object({ variant_id: uuid, quantity: z.number().int().min(1).max(100_000) }).strict()).min(1).max(100),
  address_id: uuid.nullable().optional(),
  pickup: z.boolean().optional(),
  discount_minor: z.number().int().min(0).max(1_000_000_000_000).optional(),
  delivery_fee_minor: z.number().int().min(0).max(1_000_000_000_000).optional(),
  source_channel_key: z.string().min(1).max(40).nullable().optional(),
}).strict();
export type CreateOrderRequest = z.infer<typeof createOrderRequestSchema>;

/** Submit and approve: the version the caller saw (optimistic concurrency). */
export const orderVersionRequestSchema = z.object({ expected_version: z.number().int().min(1) }).strict();
export const cancelOrderRequestSchema = z.object({ expected_version: z.number().int().min(1), reason: z.string().trim().min(1).max(500) }).strict();

export const orderItemSchema = z.object({
  variant_id: uuid.nullable(), product_name: z.string(), variant_name: z.string().nullable(), sku: z.string().nullable(),
  unit_price_minor: z.number().int().min(0), quantity: z.number().int().min(1), line_total_minor: z.number().int().min(0),
});
export const orderSchema = z.object({
  id: uuid, order_number: z.number().int().min(1), status: z.enum(ORDER_STATUSES), currency: z.string(), customer_id: uuid, version: z.number().int().min(1), placed_by_type: z.string(), created_at: z.string(),
  subtotal_minor: z.number().int().min(0), discount_minor: z.number().int().min(0), delivery_fee_minor: z.number().int().min(0), tax_minor: z.number().int().min(0), total_minor: z.number().int().min(0),
  shipping_address: z.record(z.string(), z.unknown()), customer_snapshot: z.record(z.string(), z.unknown()), items: z.array(orderItemSchema),
});
export type OrderResponse = z.infer<typeof orderSchema>;

export const createOrderResponseSchema = z.object({ order: orderSchema, created: z.boolean() });
export const submitOrderResponseSchema = z.object({ order: orderSchema, price_changed: z.boolean(), confirmation_path: z.enum(["accepted", "awaiting_approval"]) });
export const acceptanceResponseSchema = z.object({ order: orderSchema, held_lines: z.number().int().min(0) });

/** Phase 305: the two figures on Home. "today" is the shop's own day; drafts and cancelled orders are not counted. */
export const ordersTodaySchema = z.object({ today: z.number().int().min(0), waiting: z.number().int().min(0) });
export type OrdersToday = z.infer<typeof ordersTodaySchema>;
