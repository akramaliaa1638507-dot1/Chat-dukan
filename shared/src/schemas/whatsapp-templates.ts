import { z } from "zod";
import {
  TEMPLATE_BODY_MAX,
  TEMPLATE_LANGUAGE_PATTERN,
  TEMPLATE_MAX_VARIABLES,
  TEMPLATE_NAME_PATTERN,
  TEMPLATE_VALUE_MAX,
  templateVariableCount,
} from "../whatsapp/template.js";

/**
 * WhatsApp templates (phase 22D): `GET /v1/shops/:shopId/whatsapp/templates`, `POST .../templates`, `POST .../templates/sync`
 * (integrations.manage) and `POST .../whatsapp/conversations/:conversationId/template` (messages.send).
 */
export const WHATSAPP_TEMPLATE_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "paused",
  "disabled",
] as const;
export const WHATSAPP_TEMPLATE_CATEGORIES = ["utility", "marketing", "authentication"] as const;

export const whatsAppTemplateSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  language_code: z.string(),
  category: z.enum(WHATSAPP_TEMPLATE_CATEGORIES),
  body: z.string(),
  /** How many values the body needs when it is sent. */
  variables: z.number().int().min(0).max(TEMPLATE_MAX_VARIABLES),
  status: z.enum(WHATSAPP_TEMPLATE_STATUSES),
  /** Meta's short reason when it refused the template, else null. */
  rejected_reason: z.string().nullable(),
  created_at: z.string(),
});
export type WhatsAppTemplate = z.infer<typeof whatsAppTemplateSchema>;

export const whatsAppTemplatesSchema = z.object({ templates: z.array(whatsAppTemplateSchema) });
export type WhatsAppTemplates = z.infer<typeof whatsAppTemplatesSchema>;

/** One example value per variable is required by Meta when a template is created. Strict: a shop id or a status in the body is refused. */
export const createWhatsAppTemplateRequestSchema = z
  .object({
    name: z.string().regex(TEMPLATE_NAME_PATTERN),
    language_code: z.string().regex(TEMPLATE_LANGUAGE_PATTERN),
    category: z.enum(WHATSAPP_TEMPLATE_CATEGORIES),
    body: z.string().trim().min(1).max(TEMPLATE_BODY_MAX),
    examples: z.array(z.string().trim().min(1).max(TEMPLATE_VALUE_MAX)).max(TEMPLATE_MAX_VARIABLES),
  })
  .strict()
  .superRefine((v, ctx) => {
    const n = templateVariableCount(v.body);
    if (n === null)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["body"],
        message: "placeholders must be {{1}}, {{2}} ... in order",
      });
    else if (v.examples.length !== n)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["examples"],
        message: "one example per placeholder",
      });
  });
export type CreateWhatsAppTemplateRequest = z.infer<typeof createWhatsAppTemplateRequestSchema>;

export const sendWhatsAppTemplateRequestSchema = z
  .object({
    template_id: z.string().uuid(),
    params: z.array(z.string().trim().min(1).max(TEMPLATE_VALUE_MAX)).max(TEMPLATE_MAX_VARIABLES),
    idempotency_key: z.string().uuid(),
  })
  .strict();
export type SendWhatsAppTemplateRequest = z.infer<typeof sendWhatsAppTemplateRequestSchema>;
