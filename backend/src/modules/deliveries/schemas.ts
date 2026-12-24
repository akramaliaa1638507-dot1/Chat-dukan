import { DELIVERY_FAILURE_REASONS, DELIVERY_METHODS } from "@chatdukan/shared";
import { z } from "zod";

/** Phase 117: what the delivery service accepts. Strict: an unknown key (a status, a person, a currency, a cash due, a time) is refused, never ignored. */
const id = z.string().uuid();
const version = z.number().int().min(1);

export const openDeliverySchema = z
  .object({
    method: z.enum(DELIVERY_METHODS),
    courierKey: z
      .string()
      .regex(/^[a-z0-9_]{1,40}$/)
      .nullable()
      .default(null),
    idempotencyKey: z.string().min(8).max(100),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.method === "courier" && v.courierKey === null)
      ctx.addIssue({
        code: "custom",
        path: ["courierKey"],
        message: "A courier delivery needs a courier key",
      });
    if (v.method === "own_rider" && v.courierKey !== null)
      ctx.addIssue({
        code: "custom",
        path: ["courierKey"],
        message: "An own rider delivery has no courier key",
      });
  });
export const assignDeliverySchema = z
  .object({ expectedVersion: version, assigneeUserId: id })
  .strict();
export const stepDeliverySchema = z.object({ expectedVersion: version }).strict();
export const failDeliverySchema = z
  .object({ expectedVersion: version, reasonCode: z.enum(DELIVERY_FAILURE_REASONS) })
  .strict();
export const cancelDeliverySchema = z
  .object({ expectedVersion: version, reason: z.string().trim().min(1).max(500) })
  .strict();
export const recordCashSchema = z
  .object({ expectedVersion: version, collectedMinor: z.number().int().min(0).max(10_000_000_000) })
  .strict();
/** A courier's report, already read by the backend from the courier; the report never names a version, the service reads the row itself. */
export const courierReportSchema = z
  .object({
    to: z.enum(["assigned", "picked_up", "in_transit", "delivered", "failed", "returned"]),
    failureReasonCode: z.enum(DELIVERY_FAILURE_REASONS).nullable().default(null),
    collectedMinor: z.number().int().min(0).max(10_000_000_000).nullable().default(null),
  })
  .strict();
export const listDeliveriesSchema = z
  .object({
    status: z
      .enum([
        "requested",
        "assigned",
        "picked_up",
        "in_transit",
        "delivered",
        "failed",
        "returned",
        "cancelled",
      ])
      .optional(),
    limit: z.number().int().min(1).max(100).default(50),
  })
  .strict();

export const deliveryIdSchema = id;
export const orderIdSchema = id;
