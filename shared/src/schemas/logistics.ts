import { z } from "zod";

/**
 * Merchant delivery policy (phase 40A, docs/02 section 31). Limits and approval rules the backend applies to every
 * courier choice. Money is integer minor units of the shop currency. Weights are percentages and add up to 100.
 */
const money = z.number().int().min(1).max(1_000_000_000);

export const deliveryPolicySchema = z.object({
  weight_price: z.number().int().min(0).max(100),
  weight_eta: z.number().int().min(0).max(100),
  weight_reliability: z.number().int().min(0).max(100),
  preferred_courier_key: z.string().nullable(),
  max_delivery_fee_minor: z.number().int().nullable(),
  max_fee_bp_of_order: z.number().int().nullable(),
  daily_spend_limit_minor: z.number().int().nullable(),
  approval_above_fee_minor: z.number().int().nullable(),
  auto_dispatch: z.boolean(),
  allow_alternative_provider: z.boolean(),
  max_booking_attempts: z.number().int().min(1).max(5),
  cod_allowed: z.boolean(),
  currency: z.string(),
});
export type DeliveryPolicy = z.infer<typeof deliveryPolicySchema>;

export const updateDeliveryPolicyRequestSchema = z
  .object({
    weight_price: z.number().int().min(0).max(100).optional(),
    weight_eta: z.number().int().min(0).max(100).optional(),
    weight_reliability: z.number().int().min(0).max(100).optional(),
    preferred_courier_key: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,40}$/)
      .nullable()
      .optional(),
    max_delivery_fee_minor: money.nullable().optional(),
    max_fee_bp_of_order: z.number().int().min(1).max(10_000).nullable().optional(),
    daily_spend_limit_minor: money.nullable().optional(),
    approval_above_fee_minor: money.nullable().optional(),
    auto_dispatch: z.boolean().optional(),
    allow_alternative_provider: z.boolean().optional(),
    max_booking_attempts: z.number().int().min(1).max(5).optional(),
    cod_allowed: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateDeliveryPolicyRequest = z.infer<typeof updateDeliveryPolicyRequestSchema>;

/** A price question. Coarse on purpose: no street, name or phone. The currency is the shop's and is not sent. */
export const compareCouriersRequestSchema = z
  .object({
    country: z.string().regex(/^[A-Za-z]{2}$/),
    city: z.string().trim().min(1).max(80),
    area: z.string().trim().min(1).max(80).optional(),
    pickup_city: z.string().trim().min(1).max(80),
    weight_kg: z.number().gt(0).max(1000),
    cod_amount_minor: z.number().int().min(0).max(1_000_000_000),
    order_value_minor: money,
    service_level: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,24}$/)
      .optional(),
  })
  .strict();
export type CompareCouriersRequest = z.infer<typeof compareCouriersRequestSchema>;
