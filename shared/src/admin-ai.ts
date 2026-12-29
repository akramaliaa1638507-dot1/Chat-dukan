import { z } from "zod";
import { LIMIT_AGENT_KINDS, LIMIT_PERIODS } from "./schemas/ai-limits.js";

/** Phase 247: platform staff stop AI and set a shop's AI budget. */
export const AI_SWITCH_TARGETS = ["all_shops", "platform", "everything"] as const;
const target = z.enum(AI_SWITCH_TARGETS);
const reason = z.string().trim().min(1).max(300);
const shopId = z.string().uuid();
const micro = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const budget = { agent_kind: z.enum(LIMIT_AGENT_KINDS), period: z.enum(LIMIT_PERIODS), limit_micros: micro, max_run_micros: micro, max_steps: z.number().int().min(1).max(50) };

export const adminAiSwitchListSchema = z.object({ switches: z.array(z.object({ target, state: z.enum(["blocked", "released"]), reason: z.string(), set_at: z.string() }).strict()) }).strict();
export type AdminAiSwitchList = z.infer<typeof adminAiSwitchListSchema>;
export const adminAiSwitchRequestSchema = z.object({ target, blocked: z.boolean(), reason }).strict();
export type AdminAiSwitchRequest = z.infer<typeof adminAiSwitchRequestSchema>;

export const adminAiShopSchema = z.object({
  currency: z.string().length(3),
  hold: z.object({ reason: z.string(), set_at: z.string() }).strict().nullable(),
  budgets: z.array(z.object({ ...budget, locked: z.boolean() }).strict()),
}).strict();
export type AdminAiShop = z.infer<typeof adminAiShopSchema>;
const companyBudget = { period: budget.period, limit_micros: micro, max_run_micros: micro, max_steps: budget.max_steps };
export const adminAiCompanyBudgetListSchema = z.object({ budgets: z.array(z.object({ ...companyBudget, spent_micros: micro }).strict()) }).strict();
export type AdminAiCompanyBudgetList = z.infer<typeof adminAiCompanyBudgetListSchema>;
export const adminAiCompanyBudgetRequestSchema = z.object({ ...companyBudget, reason }).strict()
  .refine((b) => b.max_run_micros <= b.limit_micros, { path: ["max_run_micros"], message: "max_run_micros must not exceed limit_micros" });
export type AdminAiCompanyBudgetRequest = z.infer<typeof adminAiCompanyBudgetRequestSchema>;
export const adminAiShopQuerySchema = z.object({ shop_id: shopId }).strict();
export const adminAiHoldRequestSchema = z.object({ shop_id: shopId, held: z.boolean(), reason }).strict();
export type AdminAiHoldRequest = z.infer<typeof adminAiHoldRequestSchema>;
export const adminAiReleaseRequestSchema = z.object({ shop_id: shopId, agent_kind: budget.agent_kind, period: budget.period, reason }).strict();
export type AdminAiReleaseRequest = z.infer<typeof adminAiReleaseRequestSchema>;
export const adminAiBudgetRequestSchema = z.object({ shop_id: shopId, ...budget, reason }).strict()
  .refine((b) => b.max_run_micros <= b.limit_micros, { path: ["max_run_micros"], message: "max_run_micros must not exceed limit_micros" });
export type AdminAiBudgetRequest = z.infer<typeof adminAiBudgetRequestSchema>;

/** Phase 253: recent AI runs, no text. */
export const adminAiRunsQuerySchema = z.object({ failed: z.enum(["true", "false"]).default("false") }).strict();
export const adminAiRunListSchema = z.object({ runs: z.array(z.object({
  id: z.string().uuid(), shop_id: z.string().uuid().nullable(), shop_name: z.string().nullable(), agent: z.string(), status: z.string(),
  reason: z.string().nullable(), steps: z.number().int().nullable(), cost_micro: z.number().int().min(0), currency: z.string().nullable(), started_at: z.string(),
}).strict()) }).strict();
export type AdminAiRunList = z.infer<typeof adminAiRunListSchema>;

/** Phase 258: AI figures per agent and the busiest shops. */
export const adminAiUsageQuerySchema = z.object({ days: z.enum(["1", "7", "30"]).default("7") }).strict();
export type AdminAiUsageDays = z.infer<typeof adminAiUsageQuerySchema>["days"];
const count = z.number().int().min(0);
const costs = z.array(z.object({ currency: z.string(), cost_micro: count }).strict());
export const adminAiUsageSchema = z.object({
  days: z.number().int(),
  agents: z.array(z.object({ agent: z.string(), calls: count, failed: count, refused: count, avg_ms: count, costs }).strict()),
  shops: z.array(z.object({ shop_id: z.string().uuid(), shop_name: z.string(), calls: count, failed: count, refused: count, costs }).strict()),
  refused_tool_calls: count,
}).strict();
export type AdminAiUsage = z.infer<typeof adminAiUsageSchema>;
