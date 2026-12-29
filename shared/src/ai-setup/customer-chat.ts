import { z } from "zod";

// Phase 264: the on/off switch of the shop's customer chat agent (AI replies to customers).
export const setCustomerChatSchema = z.object({ enabled: z.boolean() }).strict();
export type SetCustomerChat = z.infer<typeof setCustomerChatSchema>;
/** `budget_set` (phase 265): the shop has a customer chat budget. Without one the gateway refuses every call. It does not promise that anything else is ready. */
export const customerChatSchema = z.object({ enabled: z.boolean(), budget_set: z.boolean() }).strict();
export type CustomerChatSetting = z.infer<typeof customerChatSchema>;
