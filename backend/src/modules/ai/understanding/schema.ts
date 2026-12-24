import { z } from "zod";
import { defineOutputSchema } from "../prompts/output.js";

/**
 * The answer format of intent and entity extraction (phase 26): `ExtractionResult` of docs/02 section 14. The CODE owns it; a prompt
 * version stores only the key `extraction_v1`. Items carry the customer's own words: matching to real products, prices and stock is
 * done by the backend (phase 27), never by the model. Confidence is an integer in thousandths (no floats in stored or compared values).
 */
export const INTENTS = [
  "order",
  "product_question",
  "price_question",
  "stock_question",
  "order_status",
  "delivery_question",
  "payment_question",
  "complaint",
  "greeting",
  "confirmation",
  "cancellation",
  "human_request",
  "other",
  "unclear",
] as const;
export type Intent = (typeof INTENTS)[number];
export const LANGUAGES = ["ur_script", "roman_ur", "en", "mixed", "other"] as const;
export const MAX_ITEMS = 20;
export const MAX_ADDRESS_FRAGMENTS = 10;
export const EXTRACTION_KEY = "extraction_v1";

export const extractionSchema = z
  .object({
    intent: z.enum(INTENTS),
    confidence_milli: z.number().int().min(0).max(1000),
    language: z.enum(LANGUAGES),
    items: z
      .array(
        z
          .object({
            name_text: z.string().min(1).max(120),
            quantity: z.number().int().min(1).max(1000).nullable(),
            unit: z.string().max(20).nullable(),
          })
          .strict(),
      )
      .max(MAX_ITEMS),
    address_fragments: z.array(z.string().min(1).max(200)).max(MAX_ADDRESS_FRAGMENTS),
    needs_clarification: z.boolean(),
  })
  .strict();
export type Extraction = z.infer<typeof extractionSchema>;

// Strict provider schema: every key required, nothing extra, nullable by type list (the plain subset all three providers accept, item 255).
const jsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "intent",
    "confidence_milli",
    "language",
    "items",
    "address_fragments",
    "needs_clarification",
  ],
  properties: {
    intent: { type: "string", enum: [...INTENTS] },
    confidence_milli: { type: "integer", minimum: 0, maximum: 1000 },
    language: { type: "string", enum: [...LANGUAGES] },
    items: {
      type: "array",
      maxItems: MAX_ITEMS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name_text", "quantity", "unit"],
        properties: {
          name_text: { type: "string" },
          quantity: { type: ["integer", "null"] },
          unit: { type: ["string", "null"] },
        },
      },
    },
    address_fragments: {
      type: "array",
      maxItems: MAX_ADDRESS_FRAGMENTS,
      items: { type: "string" },
    },
    needs_clarification: { type: "boolean" },
  },
} as const;

export const EXTRACTION_OUTPUT = defineOutputSchema<Extraction>({
  key: EXTRACTION_KEY,
  schemaName: "extraction",
  jsonSchema: jsonSchema as unknown as Record<string, unknown>,
  validator: extractionSchema,
});

/** What the caller gets when nothing usable came back: the safe answer is to ask, never to guess. */
export const UNCLEAR_EXTRACTION: Extraction = Object.freeze({
  intent: "unclear",
  confidence_milli: 0,
  language: "other",
  items: [],
  address_fragments: [],
  needs_clarification: true,
}) as Extraction;
