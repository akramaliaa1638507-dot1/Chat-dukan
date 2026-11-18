import { z } from "zod";

/**
 * Privacy contracts (docs/02 section 26). Retention choices are a closed list: the server and the database refuse
 * any other number, so the screens offer exactly these.
 */
export const RETENTION_CHAT_DAYS = [90, 180, 365, 730] as const;
export const RETENTION_MEDIA_DAYS = [30, 90, 180, 365] as const;
export const AI_MEMORY_DAYS = [90, 180, 365, 730] as const;

const oneOf = <T extends readonly number[]>(values: T) =>
  z
    .number()
    .refine((n) => (values as readonly number[]).includes(n), { message: "Not an allowed value" });

export const retentionSettingsSchema = z.object({
  retention_chat_days: oneOf(RETENTION_CHAT_DAYS),
  retention_media_days: oneOf(RETENTION_MEDIA_DAYS),
  ai_memory_days: oneOf(AI_MEMORY_DAYS),
});
export type RetentionSettings = z.infer<typeof retentionSettingsSchema>;

/** Defaults used while a shop has not chosen anything (brief 3.8, docs/05 section 10). */
export const DEFAULT_RETENTION: RetentionSettings = {
  retention_chat_days: 365,
  retention_media_days: 90,
  ai_memory_days: 365,
};

export const privacySettingsResponseSchema = retentionSettingsSchema.extend({
  /** False while the shop is still on the defaults (nothing saved yet). */
  customized: z.boolean(),
});
export type PrivacySettingsResponse = z.infer<typeof privacySettingsResponseSchema>;

/** Body of PUT /privacy/settings. All three values are sent every time; unknown fields are refused. */
export const updatePrivacySettingsRequestSchema = retentionSettingsSchema.strict();
export type UpdatePrivacySettingsRequest = z.infer<typeof updatePrivacySettingsRequestSchema>;

export const CONSENT_PURPOSES = [
  "messaging_opt_in",
  "marketing",
  "data_processing",
  "terms",
  "privacy_notice",
  "ai_processing",
] as const;
export const CONSENT_CHANNELS = ["whatsapp", "sms", "email", "web", "api", "in_app"] as const;
export const consentPurposeSchema = z.enum(CONSENT_PURPOSES);
export const consentChannelSchema = z.enum(CONSENT_CHANNELS);

/** Body of POST /privacy/consents: a merchant records what a customer agreed to or withdrew. */
export const recordConsentRequestSchema = z
  .object({
    customer_id: z.string().uuid(),
    purpose: consentPurposeSchema,
    granted: z.boolean(),
    channel: consentChannelSchema.optional(),
    text_version: z.string().trim().min(1).max(40),
  })
  .strict();
export type RecordConsentRequest = z.infer<typeof recordConsentRequestSchema>;

export const consentEntrySchema = z.object({
  id: z.string().regex(/^[0-9]{1,19}$/),
  subject_type: z.enum(["customer", "member"]),
  customer_id: z.string().uuid().nullable(),
  user_id: z.string().uuid().nullable(),
  purpose: consentPurposeSchema,
  granted: z.boolean(),
  channel: consentChannelSchema.nullable(),
  text_version: z.string(),
  source: z.enum(["merchant_recorded", "customer_action", "system"]),
  created_at: z.string(),
});
export type ConsentEntry = z.infer<typeof consentEntrySchema>;

export const consentPageSchema = z.object({
  entries: z.array(consentEntrySchema),
  next_before: z
    .string()
    .regex(/^[0-9]{1,19}$/)
    .nullable(),
});
export type ConsentPage = z.infer<typeof consentPageSchema>;

export const DATA_REQUEST_TYPES = ["export", "delete_customer"] as const;
export const DATA_REQUEST_STATUSES = [
  "requested",
  "processing",
  "completed",
  "failed",
  "cancelled",
] as const;

export const dataRequestSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(DATA_REQUEST_TYPES),
  customer_id: z.string().uuid(),
  status: z.enum(DATA_REQUEST_STATUSES),
  requested_by: z.string().uuid(),
  requested_at: z.string(),
  started_at: z.string().nullable(),
  completed_at: z.string().nullable(),
  failure_code: z.string().nullable(),
  /** Counts per handler, for example {"messages": {"deleted": 12}}. Never personal content. */
  result: z.record(z.string(), z.unknown()),
});
export type DataRequest = z.infer<typeof dataRequestSchema>;

export const dataRequestPageSchema = z.object({
  requests: z.array(dataRequestSchema),
  next_before: z.string().nullable(),
});
export type DataRequestPage = z.infer<typeof dataRequestPageSchema>;

/** Body of POST /privacy/export. */
export const exportRequestSchema = z.object({ customer_id: z.string().uuid() }).strict();
export type ExportRequest = z.infer<typeof exportRequestSchema>;

/** Body of POST /privacy/delete-customer. `confirm: true` must be sent on purpose: deletion cannot be undone. */
export const deleteCustomerRequestSchema = z
  .object({ customer_id: z.string().uuid(), confirm: z.literal(true) })
  .strict();
export type DeleteCustomerRequest = z.infer<typeof deleteCustomerRequestSchema>;

/** Export answer: the request record plus the data, delivered once in this response and not stored. */
export const exportResponseSchema = z.object({
  request: dataRequestSchema,
  export: z.object({
    generated_at: z.string(),
    customer_id: z.string().uuid(),
    /** One entry per data holder (messages, orders, ...). Shape is owned by each holder. */
    parts: z.record(z.string(), z.unknown()),
  }),
});
export type ExportResponse = z.infer<typeof exportResponseSchema>;

export const deleteResponseSchema = z.object({ request: dataRequestSchema });
export type DeleteResponse = z.infer<typeof deleteResponseSchema>;
