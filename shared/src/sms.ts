import { z } from "zod";

/** Phase 217: order SMS settings of a shop, and our approval (docs/21). */
export const smsSettingsRequestSchema = z.object({ enabled: z.boolean(), language: z.enum(["en", "ur"]) }).strict();
export type SmsSettingsRequest = z.infer<typeof smsSettingsRequestSchema>;
export const smsSettingsStateSchema = z.object({ enabled: z.boolean(), language: z.enum(["en", "ur"]), approved: z.boolean() }).strict();
export type SmsSettingsState = z.infer<typeof smsSettingsStateSchema>;

export const adminSmsListSchema = z.object({ shops: z.array(z.object({ shop_id: z.string().uuid(), shop_name: z.string(), language: z.enum(["en", "ur"]), approved: z.boolean() }).strict()) }).strict();
export type AdminSmsList = z.infer<typeof adminSmsListSchema>;
export const adminSmsApprovalRequestSchema = z.object({ shop_id: z.string().uuid(), shop_name: z.string().min(1).max(200), approved: z.boolean() }).strict();
export type AdminSmsApprovalRequest = z.infer<typeof adminSmsApprovalRequestSchema>;
