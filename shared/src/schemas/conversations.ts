import { z } from "zod";

/**
 * Conversations, messages and the unified inbox (docs/02 section 37). One conversation per customer and channel identity.
 * Messages are written once; only their delivery state moves (queued, sent, delivered, read, failed). Text that comes from a
 * customer is untrusted: screens show it as plain text only. The client never sends a shop id.
 */
export const CONVERSATION_LIMITS = {
  pageSize: 30,
  maxPageSize: 100,
  maxTextLength: 4096,
  previewLength: 120,
} as const;

export const CONVERSATION_STATUSES = ["open", "pending_merchant", "closed"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];
/** on: the AI may answer. paused: the AI waits (the merchant chose). human: a member is handling it, the AI stays out. */
export const AI_MODES = ["on", "paused", "human"] as const;
export type AiMode = (typeof AI_MODES)[number];

export const MESSAGE_DIRECTIONS = ["in", "out"] as const;
export const MESSAGE_SENDERS = ["customer", "ai", "merchant", "system"] as const;
export const MESSAGE_CONTENT_TYPES = [
  "text",
  "audio",
  "image",
  "video",
  "document",
  "template",
] as const;
export const MESSAGE_DELIVERY_STATUSES = [
  "received",
  "queued",
  "sent",
  "delivered",
  "read",
  "failed",
] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];
export type MessageSender = (typeof MESSAGE_SENDERS)[number];
export type MessageContentType = (typeof MESSAGE_CONTENT_TYPES)[number];
export type MessageDeliveryStatus = (typeof MESSAGE_DELIVERY_STATUSES)[number];

const isoDate = z.string();

export const lastMessageSchema = z.object({
  direction: z.enum(MESSAGE_DIRECTIONS),
  sender_type: z.enum(MESSAGE_SENDERS),
  content_type: z.enum(MESSAGE_CONTENT_TYPES),
  /** The first characters of the text, or null for a message without text. */
  preview: z.string().nullable(),
  created_at: isoDate,
});
export type LastMessage = z.infer<typeof lastMessageSchema>;

export const conversationSummarySchema = z.object({
  id: z.string().uuid(),
  customer_id: z.string().uuid(),
  customer_name: z.string().nullable(),
  customer_phone: z.string().nullable(),
  channel_key: z.string(),
  status: z.enum(CONVERSATION_STATUSES),
  ai_mode: z.enum(AI_MODES),
  assigned_membership_id: z.string().uuid().nullable(),
  unread_count: z.number().int().min(0),
  language_code: z.string().nullable(),
  last_message_at: isoDate.nullable(),
  last_inbound_at: isoDate.nullable(),
  last_message: lastMessageSchema.nullable(),
  created_at: isoDate,
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const conversationPageSchema = z.object({
  conversations: z.array(conversationSummarySchema),
  total: z.number().int().min(0),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type ConversationPage = z.infer<typeof conversationPageSchema>;

export const listConversationsQuerySchema = z
  .object({
    status: z.enum(CONVERSATION_STATUSES).optional(),
    /** Only conversations a member handles. */
    assigned_membership_id: z.string().uuid().optional(),
    unassigned: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    unread: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    /** Part of the customer's name or phone number. */
    q: z.string().trim().min(1).max(100).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(CONVERSATION_LIMITS.maxPageSize)
      .default(CONVERSATION_LIMITS.pageSize),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;

export const messageSchema = z.object({
  id: z.string().uuid(),
  conversation_id: z.string().uuid(),
  direction: z.enum(MESSAGE_DIRECTIONS),
  sender_type: z.enum(MESSAGE_SENDERS),
  content_type: z.enum(MESSAGE_CONTENT_TYPES),
  text: z.string().nullable(),
  media: z
    .object({
      id: z.string().uuid(),
      kind: z.string(),
      mime: z.string(),
      size_bytes: z.number().int(),
      transcript: z.string().nullable(),
      analysis: z
        .object({
          kind: z.enum(["product_photo", "payment_screenshot", "document", "other", "unreadable"]),
          summary: z.string(),
          needs_merchant: z.boolean(),
        })
        .nullable(),
    })
    .nullable(),
  delivery_status: z.enum(MESSAGE_DELIVERY_STATUSES),
  failed_reason: z.string().nullable(),
  throttled: z.boolean(),
  created_at: isoDate,
});
export type Message = z.infer<typeof messageSchema>;

/** Newest first. `before` is the id of the oldest message the screen already has; the next page is older than that. */
export const listMessagesQuerySchema = z
  .object({
    before: z.string().uuid().optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(CONVERSATION_LIMITS.maxPageSize)
      .default(CONVERSATION_LIMITS.pageSize),
  })
  .strict();
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;

export const messagePageSchema = z.object({
  messages: z.array(messageSchema),
  /** The id to send as `before` for older messages, or null when this is the start of the thread. */
  next_before: z.string().uuid().nullable(),
});
export type MessagePage = z.infer<typeof messagePageSchema>;

/** A short-lived link to the file of one message (phase 22F). Every request makes a new link; it stops working after `expires_in_seconds`. */
export const mediaLinkSchema = z.object({
  url: z.string().url(),
  expires_in_seconds: z.number().int().positive(),
  kind: z.enum(["image", "audio", "video", "document", "sticker"]),
  mime: z.string().min(3).max(100),
  size_bytes: z.number().int().nonnegative(),
});
export type MediaLink = z.infer<typeof mediaLinkSchema>;

/**
 * A member's reply. It is stored as `queued`. Sending it out belongs to the channel adapters (phases 21 and 22): until one is
 * connected the message stays queued. `idempotency_key` is made by the screen once per press of Send.
 */
export const sendMessageRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(CONVERSATION_LIMITS.maxTextLength),
    idempotency_key: z.string().uuid(),
  })
  .strict();
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;

export const sendMessageResultSchema = z.object({ message: messageSchema, replayed: z.boolean() });
export type SendMessageResult = z.infer<typeof sendMessageResultSchema>;

/** `"me"` assigns the caller. `null` removes the assignment. Assigning to another member needs conversations.assign. */
export const updateConversationRequestSchema = z
  .object({
    status: z.enum(CONVERSATION_STATUSES).optional(),
    ai_mode: z.enum(AI_MODES).optional(),
    assigned_membership_id: z.union([z.literal("me"), z.string().uuid(), z.null()]).optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to change" });
export type UpdateConversationRequest = z.infer<typeof updateConversationRequestSchema>;
