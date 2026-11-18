import { z } from "zod";

/**
 * Connecting a shop's WhatsApp number (phase 22B): `GET /v1/shops/:shopId/whatsapp` and `POST /v1/shops/:shopId/whatsapp/connect`
 * (permission integrations.manage). The token Meta gives is kept on the server only and never appears in any answer.
 */
export const WHATSAPP_ACCOUNT_STATUSES = [
  "pending",
  "connected",
  "error",
  "disabled",
  "revoked",
] as const;
export type WhatsAppAccountStatus = (typeof WHATSAPP_ACCOUNT_STATUSES)[number];

export const whatsAppAccountSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(WHATSAPP_ACCOUNT_STATUSES),
  /** The number as WhatsApp shows it (for example "+92 300 1234567"), or null when Meta did not give it. */
  phone: z.string().nullable(),
  /** The verified business name of the number. */
  name: z.string().nullable(),
  /** A short code such as "subscribe_failed", never a provider message. */
  last_error: z.string().nullable(),
});
export type WhatsAppAccount = z.infer<typeof whatsAppAccountSchema>;

export const whatsAppConnectionStateSchema = z.object({
  /** False when this server has no Meta app settings: the connect button must stay hidden. */
  configured: z.boolean(),
  /** Public values for opening Meta's sign-up window in the browser. Null when not configured. */
  signup: z
    .object({ app_id: z.string(), config_id: z.string(), graph_version: z.string() })
    .nullable(),
  accounts: z.array(whatsAppAccountSchema),
});
export type WhatsAppConnectionState = z.infer<typeof whatsAppConnectionStateSchema>;

/**
 * What the browser got from Meta's window: the one-time `code` and the two ids. The ids are only claims: the server checks them against
 * what the code really reaches before it stores anything. Strict: a shop id or a token in the body is refused.
 */
export const connectWhatsAppRequestSchema = z
  .object({
    code: z.string().trim().min(1).max(2000),
    waba_id: z.string().regex(/^[0-9]{1,30}$/),
    phone_number_id: z.string().regex(/^[0-9]{1,30}$/),
  })
  .strict();
export type ConnectWhatsAppRequest = z.infer<typeof connectWhatsAppRequestSchema>;
