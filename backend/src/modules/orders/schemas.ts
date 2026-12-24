import { z } from "zod";

/** Phase 100: what the order service accepts. Strict: an unknown key (for example a price, a status or a person) is refused, never ignored. */
const id = z.string().uuid();
export const createDraftSchema = z
  .object({
    customerId: id,
    idempotencyKey: z.string().min(8).max(100),
    lines: z
      .array(z.object({ variantId: id, quantity: z.number().int().min(1).max(100_000) }).strict())
      .min(1)
      .max(100),
    /** One of the customer's saved addresses; its content is copied into the order. Leave out for a pickup or while it is not known yet. */
    addressId: id.nullable().default(null),
    pickup: z.boolean().default(false),
    discountMinor: z.number().int().min(0).max(1_000_000_000_000).default(0),
    deliveryFeeMinor: z.number().int().min(0).max(1_000_000_000_000).default(0),
    sourceChannelKey: z.string().min(1).max(40).nullable().default(null),
  })
  .strict();
export type CreateDraftInput = z.infer<typeof createDraftSchema>;

export const submitSchema = z.object({ expectedVersion: z.number().int().min(1) }).strict();
export type SubmitInput = z.infer<typeof submitSchema>;
export const orderIdSchema = id;
