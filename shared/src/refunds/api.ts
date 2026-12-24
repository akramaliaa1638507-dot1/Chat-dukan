import { z } from "zod";
import { REFUND_MODES, REFUND_REASONS, REFUND_REQUESTERS, REFUND_STATUSES } from "./states.js";

/**
 * Phase 114: the shape of the refund API of a shop (`/v1/shops/:shopId/refunds`). Snake case on the wire. Requests are STRICT: a status, a mode, a
 * currency, an order, a person or a shop in a body is a 422, never ignored. The order and the currency come from the payment, the mode from the payment
 * method, the shop and the person from the signed-in membership. The AI has no route here: it opens requests through the backend only.
 */
const uuid = z.string().uuid();
const version = z.number().int().min(1);

export const openRefundRequestSchema = z
  .object({
    payment_id: uuid,
    amount_minor: z.number().int().min(1).max(10_000_000_000),
    reason_code: z.enum(REFUND_REASONS),
    idempotency_key: z.string().min(8).max(100),
    return_id: uuid.nullable().optional(),
  })
  .strict();
export type OpenRefundRequest = z.infer<typeof openRefundRequestSchema>;

export const approveRefundRequestSchema = z.object({ expected_version: version }).strict();
export const rejectRefundRequestSchema = z
  .object({ expected_version: version, reason: z.string().trim().min(1).max(500) })
  .strict();
/** The merchant says the money went back outside ChatDukan. `true` is the only accepted value. */
export const completeRefundRequestSchema = z
  .object({ expected_version: version, money_returned: z.literal(true) })
  .strict();
export const failRefundRequestSchema = z
  .object({ expected_version: version, reason: z.string().trim().min(1).max(500) })
  .strict();

/**
 * The list asks for the refunds of one payment, or of one order, or (phase 127) the refunds of the shop in some statuses, newest first. Never two of these together and never none.
 * `status` is one status or several separated by commas (`approved,processing`), at most six; `limit` is 1 to 50 (default 50).
 */
export const listRefundsQuerySchema = z.union([
  z.object({ payment_id: uuid }).strict(),
  z.object({ order_id: uuid }).strict(),
  z
    .object({
      status: z
        .string()
        .transform((s) => s.split(","))
        .pipe(z.array(z.enum(REFUND_STATUSES)).min(1).max(6)),
      limit: z.coerce.number().int().min(1).max(50).optional(),
    })
    .strict(),
]);

export const refundSchema = z.object({
  id: uuid,
  payment_id: uuid,
  order_id: uuid,
  return_id: uuid.nullable(),
  amount_minor: z.number().int().min(1),
  currency: z.string(),
  status: z.enum(REFUND_STATUSES),
  mode: z.enum(REFUND_MODES),
  reason_code: z.enum(REFUND_REASONS),
  requested_by: z.enum(REFUND_REQUESTERS),
  decided_at: z.string().nullable(),
  status_reason: z.string().nullable(),
  completed_at: z.string().nullable(),
  version,
  created_at: z.string(),
});
export type RefundResponse = z.infer<typeof refundSchema>;
export const openRefundResponseSchema = z.object({ refund: refundSchema, created: z.boolean() });
export const listRefundsResponseSchema = z.object({ refunds: z.array(refundSchema) });
export const completeRefundResponseSchema = z.object({
  refund: refundSchema,
  payment: z.object({ status: z.string(), refunded_minor: z.number().int().min(0) }),
});
