import { z } from "zod";

/**
 * The merchant assistant threads (phase 33B-2): `/v1/shops/:shopId/ai/assistant`. Every route needs `ai.use`. A thread is PRIVATE to the person
 * who started it: the person is the verified caller, so no user id and no shop id is ever read from a URL or a body. Bodies are strict.
 * The text is plain text (no files here), at most 4000 characters, the same limit as the database (migration 33).
 */
export const ASSISTANT_LIMITS = {
  maxTextLength: 4000,
  maxTitleLength: 120,
  listLimitDefault: 50,
  listLimitMax: 100,
  threadListMax: 100,
} as const;
export const ASSISTANT_THREAD_STATUSES = ["open", "archived"] as const;
export const ASSISTANT_ROLES = ["user", "assistant"] as const;

const title = z.string().trim().min(1).max(ASSISTANT_LIMITS.maxTitleLength);

export const assistantThreadSchema = z.object({
  id: z.string().uuid(),
  title: z.string().nullable(),
  status: z.enum(ASSISTANT_THREAD_STATUSES),
  created_at: z.string(),
  /** Computed when listed (no counter is kept on the thread). Null for a thread without messages. */
  last_message_at: z.string().nullable(),
  message_count: z.number().int().nonnegative(),
});
export type AssistantThread = z.infer<typeof assistantThreadSchema>;

/** `assistant_available` is false when the shop's assistant is not switched on (or is paused): the screens then say so instead of letting a message fail. */
export const assistantThreadListSchema = z.object({
  threads: z.array(assistantThreadSchema),
  assistant_available: z.boolean(),
});
export type AssistantThreadList = z.infer<typeof assistantThreadListSchema>;

export const listAssistantThreadsQuerySchema = z
  .object({ status: z.enum(ASSISTANT_THREAD_STATUSES).optional() })
  .strict();
export type ListAssistantThreadsQuery = z.infer<typeof listAssistantThreadsQuerySchema>;

export const createAssistantThreadRequestSchema = z.object({ title: title.optional() }).strict();
export type CreateAssistantThreadRequest = z.infer<typeof createAssistantThreadRequestSchema>;

/** `title: null` removes the title. */
export const updateAssistantThreadRequestSchema = z
  .object({
    title: title.nullable().optional(),
    status: z.enum(ASSISTANT_THREAD_STATUSES).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change" });
export type UpdateAssistantThreadRequest = z.infer<typeof updateAssistantThreadRequestSchema>;

export const assistantMessageSchema = z.object({
  id: z.string().uuid(),
  thread_id: z.string().uuid(),
  seq: z.number().int().min(1),
  role: z.enum(ASSISTANT_ROLES),
  text: z.string(),
  created_at: z.string(),
});
export type AssistantMessage = z.infer<typeof assistantMessageSchema>;

/** Messages after `after_seq` (default 0), oldest first, so a screen can poll for the answer with the last number it has. */
export const listAssistantMessagesQuerySchema = z
  .object({
    after_seq: z.coerce.number().int().min(0).max(1000).default(0),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(ASSISTANT_LIMITS.listLimitMax)
      .default(ASSISTANT_LIMITS.listLimitDefault),
  })
  .strict();
export type ListAssistantMessagesQuery = z.infer<typeof listAssistantMessagesQuerySchema>;

export const assistantMessageListSchema = z.object({ messages: z.array(assistantMessageSchema) });
export type AssistantMessageList = z.infer<typeof assistantMessageListSchema>;

export const sendAssistantMessageRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(ASSISTANT_LIMITS.maxTextLength),
    idempotency_key: z.string().uuid(),
  })
  .strict();
export type SendAssistantMessageRequest = z.infer<typeof sendAssistantMessageRequestSchema>;

export const sendAssistantMessageResultSchema = z.object({
  message: assistantMessageSchema,
  replayed: z.boolean(),
});
export type SendAssistantMessageResult = z.infer<typeof sendAssistantMessageResultSchema>;
