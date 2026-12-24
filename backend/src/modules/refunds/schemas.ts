import { REFUND_REASONS } from "@chatdukan/shared";
import { z } from "zod";

/** Phase 112: what the refund service accepts. Strict: an unknown key (a status, a person, a mode, a currency, a time) is refused, never ignored. */
const id = z.string().uuid();
const version = z.number().int().min(1);

/** Opening a request. The amount is in minor units; mode, currency, order and the requester are decided by the backend. */
export const openRefundSchema = z
  .object({
    amountMinor: z.number().int().min(1).max(10_000_000_000),
    reasonCode: z.enum(REFUND_REASONS),
    idempotencyKey: z.string().min(8).max(100),
    returnId: id.nullable().default(null),
  })
  .strict();
export type OpenRefundInput = z.infer<typeof openRefundSchema>;

export const approveRefundSchema = z.object({ expectedVersion: version }).strict();
export const rejectRefundSchema = z
  .object({ expectedVersion: version, reason: z.string().trim().min(1).max(500) })
  .strict();
/** The merchant says the money went back outside ChatDukan. `true` is the only value accepted: the statement is the evidence. */
export const completeRefundSchema = z
  .object({ expectedVersion: version, moneyReturned: z.literal(true) })
  .strict();
export const failRefundSchema = z
  .object({ expectedVersion: version, reason: z.string().trim().min(1).max(500) })
  .strict();

export const refundIdSchema = id;
export const paymentIdSchema = id;
export const orderIdSchema = id;
