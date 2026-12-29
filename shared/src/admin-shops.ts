import { z } from "zod";

/** Phase 250: platform staff suspend and enable a shop. */
const shopId = z.string().uuid();
export const adminShopStateQuerySchema = z.object({ shop_id: shopId }).strict();
export const adminShopStateSchema = z.object({
  status: z.enum(["onboarding", "active", "suspended", "closed"]),
  suspension: z.object({ reason: z.string(), set_at: z.string() }).strict().nullable(),
}).strict();
export type AdminShopState = z.infer<typeof adminShopStateSchema>;
export const adminShopSuspendRequestSchema = z.object({ shop_id: shopId, suspended: z.boolean(), reason: z.string().trim().min(1).max(300) }).strict();
export type AdminShopSuspendRequest = z.infer<typeof adminShopSuspendRequestSchema>;
