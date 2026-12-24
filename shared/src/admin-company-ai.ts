import { z } from "zod";

/**
 * Phase 97: the shape of the admin API of the Company AI reports and hand-entered costs (`/v1/admin/company-ai`). Snake case on the wire, as the other
 * API schemas. Requests are strict: an unknown key (for example a user id or a shop id) is a 422, never ignored.
 */
export const ADMIN_COST_CATEGORIES = [
  "hosting",
  "database",
  "email",
  "sms",
  "domain",
  "other",
] as const;
const REPORT_KINDS = ["ai_cost", "ai_usage", "platform_health", "ai_provider"] as const;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])-01$/;

export const adminMeSchema = z.object({ role: z.string().nullable() }).strict();

export const adminCostRequestSchema = z
  .object({
    month: z.string().regex(MONTH, "the first day of a month, YYYY-MM-01"),
    category: z.enum(ADMIN_COST_CATEGORIES),
    vendor: z.string().trim().min(1).max(80),
    amount_minor: z.number().int().min(0).max(1_000_000_000_000),
    currency: z.string().regex(/^[A-Z]{3}$/, "three capital letters, for example USD"),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type AdminCostRequest = z.infer<typeof adminCostRequestSchema>;

export const adminReportsQuerySchema = z
  .object({
    kind: z.enum(REPORT_KINDS).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    before: z.string().datetime().optional(),
  })
  .strict();

export const adminCostsQuerySchema = z
  .object({
    month: z.string().regex(MONTH).optional(),
    include_old: z.enum(["true", "false"]).optional(),
  })
  .strict();

export const adminReportSummarySchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(REPORT_KINDS),
  period_start: z.string(),
  period_end: z.string(),
  has_narrative: z.boolean(),
  narrative_checked: z.boolean(),
  delivered_at: z.string().nullable(),
  created_at: z.string(),
});
export const adminReportListSchema = z.object({ reports: z.array(adminReportSummarySchema) });
export const adminReportDetailSchema = adminReportSummarySchema.extend({
  tables: z.unknown(),
  narrative: z.string().nullable(),
});

export const adminCostEntrySchema = z.object({
  id: z.string().uuid(),
  month: z.string(),
  category: z.enum(ADMIN_COST_CATEGORIES),
  vendor: z.string(),
  amount_minor: z.number().int().min(0),
  currency: z.string(),
  note: z.string().nullable(),
  entered_by: z.string().uuid(),
  entered_at: z.string(),
  superseded_by: z.string().uuid().nullable(),
});
export const adminCostListSchema = z.object({ costs: z.array(adminCostEntrySchema) });
export const adminCreatedSchema = z.object({ id: z.string().uuid() }).strict();
