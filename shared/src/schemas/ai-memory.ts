import { z } from "zod";
import { checkMemoryText, MEMORY_KINDS } from "../ai-memory/rules.js";

/**
 * The memory of the merchant assistant (phase 33B-3c): `/v1/shops/:shopId/ai/memory`. Reading needs `ai.use`, adding, changing and deleting
 * need `ai.manage`. The shop and the person come from the verified membership, never from a body. Bodies are strict. The text is checked
 * with the same rules as the database (`checkMemoryText`) and stored normalized.
 */
export const memoryKindSchema = z.enum(MEMORY_KINDS);

const memoryText = z
  .string()
  .superRefine((v, ctx) => {
    const r = checkMemoryText(v);
    if (!r.ok) ctx.addIssue({ code: "custom", message: r.problem });
  })
  .transform((v) => {
    const r = checkMemoryText(v);
    return r.ok ? r.text : v;
  });

export const memoryItemSchema = z.object({
  id: z.string().uuid(),
  kind: memoryKindSchema,
  content: z.string(),
  source: z.literal("human"),
  created_at: z.string(),
  expires_at: z.string(),
  /** True when the item has expired: it is shown so the merchant can renew or delete it, and it is not to be used. */
  expired: z.boolean(),
});
export type MemoryItem = z.infer<typeof memoryItemSchema>;

export const memoryListSchema = z.object({
  items: z.array(memoryItemSchema),
  max_items: z.number().int().positive(),
});
export type MemoryList = z.infer<typeof memoryListSchema>;

export const createMemoryRequestSchema = z
  .object({ kind: memoryKindSchema, content: memoryText })
  .strict();
export type CreateMemoryRequest = z.infer<typeof createMemoryRequestSchema>;

/** `renew: true` sets the expiry to 12 months from now. */
export const updateMemoryRequestSchema = z
  .object({
    kind: memoryKindSchema.optional(),
    content: memoryText.optional(),
    renew: z.literal(true).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change" });
export type UpdateMemoryRequest = z.infer<typeof updateMemoryRequestSchema>;
