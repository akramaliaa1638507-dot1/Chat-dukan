import { z } from "zod";
import { PAYMENT_METHODS, PAYMENT_STATUSES, VERIFICATION_LEVELS } from "./states.js";

/**
 * Phase 106: the shape of the payment API of a shop (`/v1/shops/:shopId/payments`). Snake case on the wire. Requests are STRICT: a status, a
 * verification level, an amount, a currency, a shop or a person in a body is a 422, never ignored. The amount and the currency come from the order,
 * the level comes from the rules of phase 103, the shop and the person come from the signed-in membership. A customer's proof is NOT a route here: it
 * comes from the channel through the worker (a later phase), and the AI never changes a payment.
 */
const uuid = z.string().uuid();
const version = z.number().int().min(1);

export const openPaymentRequestSchema = z
  .object({
    order_id: uuid,
    method_key: z.enum(PAYMENT_METHODS),
    idempotency_key: z.string().min(8).max(100),
    provider_key: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,31}$/)
      .nullable()
      .optional(),
    integration_account_id: uuid.nullable().optional(),
  })
  .strict();
export type OpenPaymentRequest = z.infer<typeof openPaymentRequestSchema>;

/** The merchant looks at a proof: confirm (a flagged proof also needs `acknowledge_flags: true`) or reject (a reason). */
export const reviewPaymentRequestSchema = z.discriminatedUnion("decision", [
  z
    .object({
      decision: z.literal("confirm"),
      expected_version: version,
      acknowledge_flags: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      decision: z.literal("reject"),
      expected_version: version,
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
]);
export type ReviewPaymentRequest = z.infer<typeof reviewPaymentRequestSchema>;

export const cancelPaymentRequestSchema = z
  .object({ expected_version: version, reason: z.string().trim().min(1).max(500) })
  .strict();
/** Ask the merchant's gateway for the checkout link of a pending link payment. */
export const createPaymentLinkRequestSchema = z
  .object({ expected_version: version.optional() })
  .strict();
export const listPaymentsQuerySchema = z.object({ order_id: uuid }).strict();

export const paymentSchema = z.object({
  id: uuid,
  order_id: uuid,
  method_key: z.enum(PAYMENT_METHODS),
  provider_key: z.string().nullable(),
  amount_minor: z.number().int().min(1),
  currency: z.string(),
  status: z.enum(PAYMENT_STATUSES),
  verification_level: z.enum(VERIFICATION_LEVELS),
  reference_claimed: z.string().nullable(),
  claimed_amount_minor: z.number().int().min(0).nullable(),
  claimed_paid_at: z.string().nullable(),
  proof_flags: z.array(z.string()),
  proof_received_at: z.string().nullable(),
  has_proof_picture: z.boolean(),
  status_reason: z.string().nullable(),
  refunded_minor: z.number().int().min(0),
  confirmed_at: z.string().nullable(),
  expires_at: z.string().nullable(),
  payment_link_url: z.string().nullable(),
  version,
  created_at: z.string(),
});
export type PaymentResponse = z.infer<typeof paymentSchema>;
export const openPaymentResponseSchema = z.object({ payment: paymentSchema, created: z.boolean() });
export const listPaymentsResponseSchema = z.object({ payments: z.array(paymentSchema) });
