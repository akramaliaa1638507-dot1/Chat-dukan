import { z } from "zod";
import { defineOutputSchema } from "../prompts/output.js";

/**
 * The answer format of image understanding (phase 32A). The CODE owns it; a prompt version stores only the key `image_analysis_v1`.
 * What the model says about a picture is a HINT for the shop, never proof: nothing here confirms a payment, an order or a product
 * (docs/04 rule 4, docs/02 section 28). Payment fields are plain bounded text as read from the picture; our own code turns an amount
 * into integer minor units (`settle.ts`). The `payment` block is always present (all null when the picture is not a payment screenshot),
 * because the plain schema subset all three providers accept (item 255) has no nullable object.
 */
export const IMAGE_KINDS = [
  "product_photo",
  "payment_screenshot",
  "document",
  "other",
  "unreadable",
] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];
export const IMAGE_ANALYSIS_KEY = "image_analysis_v1";
export const MAX_SUMMARY = 200;

const field = (max: number) => z.string().max(max).nullable();

export const imageAnalysisSchema = z
  .object({
    kind: z.enum(IMAGE_KINDS),
    confidence_milli: z.number().int().min(0).max(1000),
    legible: z.boolean(),
    summary: z.string().max(MAX_SUMMARY),
    payment: z
      .object({
        amount_text: field(40),
        currency: field(8),
        transaction_id: field(64),
        paid_at_text: field(40),
        sender_text: field(80),
        receiver_text: field(80),
        channel_text: field(40),
      })
      .strict(),
  })
  .strict();
export type ImageAnalysis = z.infer<typeof imageAnalysisSchema>;
export type PaymentFields = ImageAnalysis["payment"];

const nullableString = { type: ["string", "null"] } as const;
const jsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "confidence_milli", "legible", "summary", "payment"],
  properties: {
    kind: { type: "string", enum: [...IMAGE_KINDS] },
    confidence_milli: { type: "integer", minimum: 0, maximum: 1000 },
    legible: { type: "boolean" },
    summary: { type: "string" },
    payment: {
      type: "object",
      additionalProperties: false,
      required: [
        "amount_text",
        "currency",
        "transaction_id",
        "paid_at_text",
        "sender_text",
        "receiver_text",
        "channel_text",
      ],
      properties: {
        amount_text: nullableString,
        currency: nullableString,
        transaction_id: nullableString,
        paid_at_text: nullableString,
        sender_text: nullableString,
        receiver_text: nullableString,
        channel_text: nullableString,
      },
    },
  },
} as const;

export const IMAGE_ANALYSIS_OUTPUT = defineOutputSchema<ImageAnalysis>({
  key: IMAGE_ANALYSIS_KEY,
  schemaName: "image_analysis",
  jsonSchema: jsonSchema as unknown as Record<string, unknown>,
  validator: imageAnalysisSchema,
});
