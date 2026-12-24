import { z } from "zod";
import { REPORT_KINDS } from "../ai/platform-reports/index.js";

/**
 * Phase 96: what the admin API of the Company AI accepts. Strict objects (an unknown key is a refusal). The database checks every one of these again
 * (migration 39 check constraints); these checks exist so a bad value is a clear 422 before it reaches the database.
 */
export const COST_CATEGORIES = ["hosting", "database", "email", "sms", "domain", "other"] as const;
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;

export const costInputSchema = z
  .object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-01$/, "the first day of a month, YYYY-MM-01"),
    category: z.enum(COST_CATEGORIES),
    vendor: z.string().trim().min(1).max(80),
    amountMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR),
    currency: z.string().regex(/^[A-Z]{3}$/, "three capital letters, for example USD"),
    note: z.string().trim().max(500).nullable().default(null),
  })
  .strict();
export type CostInput = z.infer<typeof costInputSchema>;

export const reportsQuerySchema = z
  .object({
    kind: z.enum(REPORT_KINDS).nullable().default(null),
    limit: z.number().int().min(1).max(100).default(30),
    before: z.string().datetime().nullable().default(null),
  })
  .strict();
export type ReportsQuery = z.infer<typeof reportsQuerySchema>;

export const costsQuerySchema = z
  .object({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])-01$/)
      .nullable()
      .default(null),
    includeOld: z.boolean().default(false),
  })
  .strict();
export type CostsQuery = z.infer<typeof costsQuerySchema>;

export const idSchema = z.string().uuid();
