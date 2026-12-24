import { z } from "zod";

/**
 * Phase 167: the Telegram connection API of one shop (`/v1/shops/:shopId/telegram`, docs/14). Snake case on the wire. Requests are strict.
 * The bot token is a password: it is only ever SENT by the merchant (connect) and never returned, so no answer schema has a token or a secret.
 */
export const connectTelegramRequestSchema = z
  .object({ bot_token: z.string().trim().min(20).max(120) })
  .strict();
export type ConnectTelegramRequest = z.infer<typeof connectTelegramRequestSchema>;

export const telegramAccountStatusSchema = z.enum([
  "pending",
  "connected",
  "error",
  "disabled",
  "revoked",
]);

export const telegramConnectionStateSchema = z
  .object({
    /** False when this server cannot connect bots (no public address or no key for the credential store). */
    configured: z.boolean(),
    accounts: z.array(
      z
        .object({
          id: z.string().uuid(),
          status: telegramAccountStatusSchema,
          bot_username: z.string().nullable(),
          bot_name: z.string().nullable(),
          last_error: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type TelegramConnectionState = z.infer<typeof telegramConnectionStateSchema>;
