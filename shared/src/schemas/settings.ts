import { z } from "zod";
import { onboardingSchemas } from "../onboarding/spec.js";

/**
 * Shop settings (docs/02 section 28). The sections reuse the answer shapes of the onboarding wizard on purpose: what the
 * wizard asks is what Settings edits, so both validate with the same schemas.
 */
export const businessSettingsSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    timezone: z.string().min(3).max(64).optional(),
    /** Accepted only while the shop is still in onboarding (409 `currency_locked` afterwards). */
    currency: z.string().length(3).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });

/** Body of PATCH /settings: any of the sections, at least one. The business country can never be sent. */
export const updateSettingsRequestSchema = z
  .object({
    business: businessSettingsSchema.optional(),
    languages: onboardingSchemas.languages.optional(),
    ordering: onboardingSchemas.ordering.optional(),
    delivery: onboardingSchemas.delivery.optional(),
    ai: onboardingSchemas.ai.optional(),
    notifications: onboardingSchemas.notifications.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;

export const settingsResponseSchema = z.object({
  business: z.object({
    name: z.string(),
    business_country: z.string(),
    timezone: z.string(),
    currency: z.string(),
    status: z.enum(["onboarding", "active", "suspended", "closed"]),
  }),
  languages: onboardingSchemas.languages,
  ordering: onboardingSchemas.ordering,
  delivery: onboardingSchemas.delivery,
  ai: onboardingSchemas.ai,
  notifications: onboardingSchemas.notifications,
  /** Reserved (brief row 11): the assistant's autonomy level is set with the AI phases. Not available yet. */
  assistant: z.object({ available: z.literal(false), autonomy_level: z.null() }),
  editable: z.object({ currency: z.boolean() }),
  /** False while the shop still shows defaults and nothing was saved yet. */
  customized: z.boolean(),
});
export type SettingsResponse = z.infer<typeof settingsResponseSchema>;
