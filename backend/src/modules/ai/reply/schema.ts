import { z } from "zod";
import { defineOutputSchema } from "../prompts/output.js";

/**
 * The answer format of customer reply generation (phase 28A): `reply_v1`. The CODE owns it; a prompt version stores only the key.
 * The model returns ONE text and nothing else. It decides no price, no stock, no order state and no payment: those are facts the
 * backend puts into the message, and `verify.ts` refuses a text that brings a number or a payment claim the facts do not hold.
 */
export const REPLY_KEY = "reply_v1";
export const MAX_REPLY_CHARS = 1000;

export const replySchema = z.object({ text: z.string().min(1).max(MAX_REPLY_CHARS) }).strict();
export type ReplyAnswer = z.infer<typeof replySchema>;

// Strict provider schema: every key required, nothing extra (the plain subset all three providers accept, item 255).
const jsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["text"],
  properties: { text: { type: "string" } },
} as const;

export const REPLY_OUTPUT = defineOutputSchema<ReplyAnswer>({
  key: REPLY_KEY,
  schemaName: "customer_reply",
  jsonSchema: jsonSchema as unknown as Record<string, unknown>,
  validator: replySchema,
});
