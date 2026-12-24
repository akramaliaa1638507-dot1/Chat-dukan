import { PAYMENT_METHODS } from "@chatdukan/shared";
import { z } from "zod";

/** Phase 105: what the payment service accepts. Strict: an unknown key (a status, a level, an amount, a person) is refused, never ignored. */
const id = z.string().uuid();
const version = z.number().int().min(1);

export const openPaymentSchema = z
  .object({
    methodKey: z.enum(PAYMENT_METHODS),
    idempotencyKey: z.string().min(8).max(100),
    /** The gateway or wallet name (`safepay`, `easypaisa`). Needed for a link payment. */
    providerKey: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,31}$/)
      .nullable()
      .default(null),
    integrationAccountId: id.nullable().default(null),
  })
  .strict()
  .refine(
    (v) =>
      v.methodKey !== "gateway_link" || (v.providerKey !== null && v.integrationAccountId !== null),
    { message: "a link payment needs a provider and an account", path: ["providerKey"] },
  )
  .refine((v) => v.methodKey === "gateway_link" || v.integrationAccountId === null, {
    message: "only a link payment has an account",
    path: ["integrationAccountId"],
  });
export type OpenPaymentInput = z.infer<typeof openPaymentSchema>;

/** What was READ from the picture. The amount is in minor units; the checks compare it with the payment, which holds the real amount. */
export const proofClaimSchema = z
  .object({
    expectedVersion: version.optional(),
    claimedAmountMinor: z.number().int().min(0).max(10_000_000_000).nullable(),
    claimedCurrency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    transactionId: z.string().max(200).nullable(),
    paidAt: z.string().datetime({ offset: true }).nullable(),
    senderMatches: z.boolean().nullable(),
    extractionConfidence: z.enum(["high", "medium", "low"]),
    proofMediaId: id.nullable().default(null),
  })
  .strict();
export type ProofClaimInput = z.infer<typeof proofClaimSchema>;

/** A proof read from a stored picture: the service reads the analysis itself, so the caller cannot name an amount. */
export const proofFromMediaSchema = z
  .object({ expectedVersion: version.optional(), mediaId: id })
  .strict();
export type ProofFromMediaInput = z.infer<typeof proofFromMediaSchema>;

export const reviewSchema = z.discriminatedUnion("decision", [
  z
    .object({
      decision: z.literal("confirm"),
      expectedVersion: version,
      acknowledgeFlags: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      decision: z.literal("reject"),
      expectedVersion: version,
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
]);
export type ReviewInput = z.infer<typeof reviewSchema>;

export const cancelPaymentSchema = z
  .object({ expectedVersion: version, reason: z.string().trim().min(1).max(500) })
  .strict();
export type CancelPaymentInput = z.infer<typeof cancelPaymentSchema>;

/** Asking the gateway for a checkout link: only the version the caller saw. */
export const createLinkSchema = z.object({ expectedVersion: version.optional() }).strict();
export type CreateLinkBody = z.infer<typeof createLinkSchema>;

export const paymentIdSchema = id;
export const orderIdSchema = id;
