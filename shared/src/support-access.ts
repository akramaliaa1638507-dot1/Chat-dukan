import { z } from "zod";

/** Phase 252: an owner lets platform staff look at the shop for a limited time. Staff only read. */
export const SUPPORT_HOURS = [1, 24, 72] as const;
export const supportAccessRequestSchema = z.object({ hours: z.union([z.literal(0), z.literal(1), z.literal(24), z.literal(72)]) }).strict();
export type SupportAccessRequest = z.infer<typeof supportAccessRequestSchema>;
export const supportAccessStateSchema = z.object({
  active_until: z.string().nullable(),
  log: z.array(z.object({ action: z.enum(["grant", "revoke", "view"]), reason: z.string().nullable(), at: z.string() }).strict()),
}).strict();
export type SupportAccessState = z.infer<typeof supportAccessStateSchema>;

export const adminSupportViewRequestSchema = z.object({ shop_id: z.string().uuid(), reason: z.string().trim().min(1).max(300) }).strict();
export type AdminSupportViewRequest = z.infer<typeof adminSupportViewRequestSchema>;
export const adminSupportViewSchema = z.object({
  name: z.string(), status: z.string(), language: z.string().nullable(), currency: z.string().nullable(), created_at: z.string(),
  channels: z.array(z.object({ provider: z.string(), status: z.string() }).strict()),
  orders_30_days: z.array(z.object({ status: z.string(), count: z.number().int() }).strict()),
  dead_jobs: z.number().int(),
  ai_held: z.boolean(),
}).strict();
export type AdminSupportView = z.infer<typeof adminSupportViewSchema>;
