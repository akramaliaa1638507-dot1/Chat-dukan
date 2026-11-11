import { z } from "zod";

export const meResponseSchema = z.object({
  user_id: z.string().uuid(),
  email: z.string().nullable(),
  display_name: z.string().nullable(),
  /** The user's own UI language choice, if saved. Null means "use the device suggestion". */
  locale: z.string().nullable(),
});

export type MeResponse = z.infer<typeof meResponseSchema>;

/**
 * GET /v1/me/security. Reachable with a password-only token so the app can learn that a second factor
 * is needed. Every other /v1 route is closed in that state (docs/02 section 23).
 */
export const securityResponseSchema = z.object({
  aal: z.enum(["aal1", "aal2"]),
  mfa_enrolled: z.boolean(),
  email_verified: z.boolean(),
  access_blocked: z.enum(["mfa_required", "email_not_verified"]).nullable(),
});

export type SecurityResponse = z.infer<typeof securityResponseSchema>;
