import { z } from "zod";
import { REFUND_REASONS, REFUND_REQUESTERS } from "../refunds/states.js";
import { RETURN_OUTCOMES, RETURN_STATUSES } from "./states.js";

/**
 * Phase 114: the shape of the return API of a shop (`/v1/shops/:shopId/returns`). Snake case on the wire. Requests are STRICT: a status, an outcome on
 * opening, a time, a person or a shop in a body is a 422. The shop and the person come from the signed-in membership. The AI has no route here.
 */
const uuid = z.string().uuid();
const version = z.number().int().min(1);

export const openReturnRequestSchema = z
  .object({
    order_id: uuid,
    reason_code: z.enum(REFUND_REASONS),
    idempotency_key: z.string().min(8).max(100),
    items: z
      .array(
        z.object({ order_item_id: uuid, quantity: z.number().int().min(1).max(100_000) }).strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
export type OpenReturnRequest = z.infer<typeof openReturnRequestSchema>;

export const approveReturnRequestSchema = z.object({ expected_version: version }).strict();
export const rejectReturnRequestSchema = z
  .object({ expected_version: version, reason: z.string().trim().min(1).max(500) })
  .strict();
export const receiveReturnRequestSchema = z.object({ expected_version: version }).strict();
export const closeReturnRequestSchema = z
  .object({ expected_version: version, outcome: z.enum(RETURN_OUTCOMES) })
  .strict();
export const listReturnsQuerySchema = z.object({ order_id: uuid }).strict();

export const returnSchema = z.object({
  id: uuid,
  order_id: uuid,
  status: z.enum(RETURN_STATUSES),
  requested_by: z.enum(REFUND_REQUESTERS),
  reason_code: z.enum(REFUND_REASONS),
  outcome: z.enum(RETURN_OUTCOMES).nullable(),
  status_reason: z.string().nullable(),
  decided_at: z.string().nullable(),
  received_at: z.string().nullable(),
  closed_at: z.string().nullable(),
  version,
  created_at: z.string(),
  items: z.array(z.object({ order_item_id: uuid, quantity: z.number().int().min(1) })),
});
export type ReturnResponse = z.infer<typeof returnSchema>;
export const openReturnResponseSchema = z.object({ return: returnSchema, created: z.boolean() });
export const listReturnsResponseSchema = z.object({ returns: z.array(returnSchema) });
