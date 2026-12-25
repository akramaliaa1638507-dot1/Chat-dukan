import { z } from "zod";

/** The courier routes (phase 174). Mounted at /v1/shops/:shopId/courier. */
export const dispatchCourierRequestSchema = z.object({ delivery_id: z.string().uuid() }).strict();
export const cancelCourierJobRequestSchema = z.object({ confirmed_with_courier: z.boolean().default(false) }).strict();
export const courierCashRequestSchema = z.object({ collected_minor: z.number().int().min(0).max(10_000_000_000) }).strict();

export const courierKeySchema = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);

const pickupSchema = z
  .object({
    country: z.string().regex(/^[A-Z]{2}$/),
    city: z.string().trim().min(1).max(80),
    line: z.string().trim().min(1).max(200),
    contact_name: z.string().trim().min(1).max(80),
    contact_phone: z.string().trim().min(5).max(30),
  })
  .strict();

export const updateCourierSettingsRequestSchema = z.object({ enabled: z.boolean(), priority: z.number().int().min(0).max(1000), pickup: pickupSchema }).strict();
export type UpdateCourierSettingsRequest = z.infer<typeof updateCourierSettingsRequestSchema>;

export const courierJobSchema = z.object({
  id: z.string().uuid(),
  delivery_id: z.string().uuid(),
  order_id: z.string().uuid(),
  cod_amount_minor: z.number().int().nullable(),
  currency: z.string(),
  cash_due: z.boolean(),
  courier_key: z.string(),
  status: z.enum(["queued", "booking", "booked", "held", "failed", "cancelled"]),
  hold_reason: z.string().nullable(),
  booking_ref: z.string().nullable(),
  attempts_made: z.number().int(),
  /** The courier may or may not hold a booking: check there before cancelling. */
  booking_unknown: z.boolean(),
  /** The courier reported "delivered". */
  courier_delivered: z.boolean(),
  created_at: z.string(),
});
export const courierJobsResponseSchema = z.object({ jobs: z.array(courierJobSchema) });

export const courierSettingsSchema = z.object({
  courier_key: z.string(),
  name: z.string(),
  available: z.boolean(),
  enabled: z.boolean(),
  priority: z.number().int(),
  connection_status: z.string(),
  pickup: z.record(z.string(), z.unknown()).nullable(),
});
export const courierSettingsResponseSchema = z.object({ couriers: z.array(courierSettingsSchema) });

export const courierAcceptedSchema = z.object({ accepted: z.literal(true) });
export const courierSavedSchema = z.object({ saved: z.literal(true) });
export type CourierJob = z.infer<typeof courierJobSchema>;
export type CourierSettings = z.infer<typeof courierSettingsSchema>;

/** Open problems of deliveries (phase 178). */
export const deliveryExceptionsResponseSchema = z.object({
  exceptions: z.array(
    z.object({
      id: z.string().uuid(),
      delivery_id: z.string().uuid(),
      order_id: z.string().uuid(),
      order_number: z.number().int(),
      kind: z.enum(["ambiguous_address", "unusual_delay", "repeated_failure", "conflicting_tracking", "complex_recovery"]),
      detected_at: z.string(),
    }),
  ),
});
