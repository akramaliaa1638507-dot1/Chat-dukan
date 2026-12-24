import { z } from "zod";
import { DELIVERY_FAILURE_REASONS, DELIVERY_METHODS, DELIVERY_STATUSES } from "./states.js";

/**
 * Phase 118: the shape of the delivery API of a shop (`/v1/shops/:shopId/deliveries`). Snake case on the wire. Requests are STRICT: a status, a person, a
 * currency, a cash due, a shop or a time in a body is a 422, never ignored. The shop and the person come from the signed-in membership; the order's currency
 * and cash due from the order; the status from the route (one route per move). The AI and a courier have no route here.
 */
const uuid = z.string().uuid();
const version = z.number().int().min(1);

export const openDeliveryRequestSchema = z
  .object({
    order_id: uuid,
    method: z.enum(DELIVERY_METHODS),
    courier_key: z
      .string()
      .regex(/^[a-z0-9_]{1,40}$/)
      .nullable()
      .optional(),
    idempotency_key: z.string().min(8).max(100),
  })
  .strict();
export type OpenDeliveryRequest = z.infer<typeof openDeliveryRequestSchema>;

export const assignDeliveryRequestSchema = z
  .object({ expected_version: version, assignee_user_id: uuid })
  .strict();
/** The body of pick up, start transit, deliver, return and settle. */
export const stepDeliveryRequestSchema = z.object({ expected_version: version }).strict();
export const failDeliveryRequestSchema = z
  .object({ expected_version: version, reason_code: z.enum(DELIVERY_FAILURE_REASONS) })
  .strict();
export const cancelDeliveryRequestSchema = z
  .object({ expected_version: version, reason: z.string().trim().min(1).max(500) })
  .strict();
export const recordCashRequestSchema = z
  .object({
    expected_version: version,
    collected_minor: z.number().int().min(0).max(10_000_000_000),
  })
  .strict();

/** The list asks for the deliveries of one order, or for a page of the shop's (a rider sees only his own: row security). Never both. */
export const listDeliveriesQuerySchema = z.union([
  z.object({ order_id: uuid }).strict(),
  z
    .object({
      status: z.enum(DELIVERY_STATUSES).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    })
    .strict(),
]);

export const deliverySchema = z.object({
  id: uuid,
  order_id: uuid,
  method: z.enum(DELIVERY_METHODS),
  courier_key: z.string().nullable(),
  assignee_user_id: uuid.nullable(),
  status: z.enum(DELIVERY_STATUSES),
  currency: z.string(),
  cod_amount_minor: z.number().int().nullable(),
  cod_collected_minor: z.number().int().nullable(),
  cod_collected_at: z.string().nullable(),
  cod_settled_at: z.string().nullable(),
  failure_reason_code: z.enum(DELIVERY_FAILURE_REASONS).nullable(),
  status_reason: z.string().nullable(),
  attempts: z.number().int().min(0),
  tracking_number: z.string().nullable(),
  version,
  created_at: z.string(),
  updated_at: z.string(),
});
export type DeliveryResponse = z.infer<typeof deliverySchema>;
export const openDeliveryResponseSchema = z.object({
  delivery: deliverySchema,
  created: z.boolean(),
});
export const listDeliveriesResponseSchema = z.object({ deliveries: z.array(deliverySchema) });
export const recordCashResponseSchema = z.object({
  delivery: deliverySchema,
  cash: z.object({
    due_minor: z.number().int(),
    collected_minor: z.number().int(),
    matches: z.boolean(),
    short_minor: z.number().int(),
    over_minor: z.number().int(),
  }),
});
export const deliveryHistoryResponseSchema = z.object({
  events: z.array(
    z.object({
      from_status: z.enum(DELIVERY_STATUSES).nullable(),
      to_status: z.enum(DELIVERY_STATUSES),
      actor_type: z.enum(["user", "system"]),
      reason_code: z.string().nullable(),
      reason: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
});

export type AssignDeliveryRequest = z.infer<typeof assignDeliveryRequestSchema>;
export type StepDeliveryRequest = z.infer<typeof stepDeliveryRequestSchema>;
export type FailDeliveryRequest = z.infer<typeof failDeliveryRequestSchema>;
export type CancelDeliveryRequest = z.infer<typeof cancelDeliveryRequestSchema>;
export type RecordCashRequest = z.infer<typeof recordCashRequestSchema>;
export type OpenDeliveryResponse = z.infer<typeof openDeliveryResponseSchema>;
export type ListDeliveriesResponse = z.infer<typeof listDeliveriesResponseSchema>;
export type RecordCashResponse = z.infer<typeof recordCashResponseSchema>;
export type DeliveryHistoryResponse = z.infer<typeof deliveryHistoryResponseSchema>;
