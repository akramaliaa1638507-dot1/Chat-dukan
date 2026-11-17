import { z } from "zod";

/**
 * Website live chat widget (phase 21). Two different doors share this file:
 *  1. The PUBLIC chat routes (`/v1/public/chat/:slug/...`, no sign-in): what a visitor of a merchant's website may see and send.
 *     Every answer is an allow list: no shop id, no customer id, no merchant name, no internal status.
 *  2. The MERCHANT switch (`GET` and `PUT /v1/shops/:shopId/web-chat`, permission integrations.manage).
 */
export const WEB_CHAT_LIMITS = {
  maxTextLength: 2000,
  maxNameLength: 40,
  historyLength: 50,
} as const;

export const publicChatConfigSchema = z.object({
  shop: z.object({ name: z.string(), language: z.string() }),
});
export type PublicChatConfig = z.infer<typeof publicChatConfigSchema>;

/** The visitor token: signed by the server, bound to one shop, carries no personal data. Kept by the widget in its own storage. */
export const publicChatSessionSchema = z.object({ token: z.string().min(20).max(200) });
export type PublicChatSession = z.infer<typeof publicChatSessionSchema>;

/**
 * `client_message_id` is made by the widget for each message and sent again unchanged on a retry: the same id stores one message.
 * `name` is optional and untrusted (it becomes the customer's name for a new visitor).
 */
export const publicChatSendRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(WEB_CHAT_LIMITS.maxTextLength),
    client_message_id: z.string().uuid(),
    name: z.string().trim().min(1).max(WEB_CHAT_LIMITS.maxNameLength).optional(),
  })
  .strict();
export type PublicChatSendRequest = z.infer<typeof publicChatSendRequestSchema>;

export const publicChatSentSchema = z.object({ id: z.string().uuid(), duplicate: z.boolean() });
export type PublicChatSent = z.infer<typeof publicChatSentSchema>;

/** `from` is only who spoke: the visitor, or the shop (a member, the assistant or the system, the visitor cannot tell and need not). */
export const visitorMessageSchema = z.object({
  id: z.string().uuid(),
  from: z.enum(["visitor", "shop"]),
  text: z.string(),
  created_at: z.string(),
});
export type VisitorMessage = z.infer<typeof visitorMessageSchema>;

/** The newest messages of the visitor's own conversation, oldest first. */
export const publicChatMessagesSchema = z.object({ messages: z.array(visitorMessageSchema) });
export type PublicChatMessages = z.infer<typeof publicChatMessagesSchema>;

/** What a merchant sees on the switch screen. */
export const webChatStateSchema = z.object({
  enabled: z.boolean(),
  slug: z.string(),
  /** False while the shop is still in setup or is not active: the chat cannot be turned on then (it can always be turned off). */
  can_enable: z.boolean(),
});
export type WebChatState = z.infer<typeof webChatStateSchema>;

/** Full replacement, so sending the same body twice is harmless. A shop id in the body is refused (strict). */
export const setWebChatRequestSchema = z.object({ enabled: z.boolean() }).strict();
export type SetWebChatRequest = z.infer<typeof setWebChatRequestSchema>;
