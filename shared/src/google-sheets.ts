import { z } from "zod";

/** Phase 200: `/v1/shops/:shopId/google-sheets` (docs/19). No answer has a token or a secret. */
export const googleSheetsCompleteRequestSchema = z.object({ code: z.string().min(1).max(2048), state: z.string().min(10).max(1024) }).strict();
export type GoogleSheetsCompleteRequest = z.infer<typeof googleSheetsCompleteRequestSchema>;

export const googleSheetsStartResponseSchema = z.object({ authorize_url: z.string().url() }).strict();

export const googleSheetsConnectionStateSchema = z
  .object({
    /** False when this server has no Google app or no key for the credential store. */
    configured: z.boolean(),
    accounts: z.array(
      z
        .object({
          id: z.string().uuid(),
          status: z.enum(["pending", "connected", "error", "disabled", "revoked"]),
          last_error: z.string().nullable(),
          last_sync_at: z.string().nullable(),
          sheet_url: z.string().url().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type GoogleSheetsConnectionState = z.infer<typeof googleSheetsConnectionStateSchema>;
