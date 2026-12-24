import { REFUND_REASONS, RETURN_OUTCOMES } from "@chatdukan/shared";
import { z } from "zod";

/** Phase 113: what the return service accepts. Strict: an unknown key (a status, a person, a time, an order) is refused, never ignored. */
const id = z.string().uuid();
const version = z.number().int().min(1);

export const openReturnSchema = z
  .object({
    reasonCode: z.enum(REFUND_REASONS),
    idempotencyKey: z.string().min(8).max(100),
    /** The order lines that come back and how many of each. One line appears once. */
    items: z
      .array(z.object({ orderItemId: id, quantity: z.number().int().min(1).max(100_000) }).strict())
      .min(1)
      .max(100)
      .refine((v) => new Set(v.map((i) => i.orderItemId)).size === v.length, {
        message: "a line appears once",
      }),
  })
  .strict();
export type OpenReturnInput = z.infer<typeof openReturnSchema>;

export const approveReturnSchema = z.object({ expectedVersion: version }).strict();
export const rejectReturnSchema = z
  .object({ expectedVersion: version, reason: z.string().trim().min(1).max(500) })
  .strict();
export const receiveReturnSchema = z.object({ expectedVersion: version }).strict();
export const closeReturnSchema = z
  .object({ expectedVersion: version, outcome: z.enum(RETURN_OUTCOMES) })
  .strict();

export const returnIdSchema = id;
export const orderIdSchema = id;
