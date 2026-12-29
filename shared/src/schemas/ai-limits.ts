import { z } from "zod";

/**
 * AI limits of a shop (phase 33-1): `/v1/shops/:shopId/ai/limits`. Budgets, the kill switches of THIS shop, and what the AI cost.
 * All routes need `ai.manage`. Bodies are strict; no shop id and no user id is ever read from a body. Money is integer micro-units
 * (millionths of the shop's currency), never a float.
 */
export const LIMIT_AGENT_KINDS = ["customer_chat", "merchant_assistant", "logistics_exception"] as const;
export const LIMIT_PERIODS = ["day", "month"] as const;
export const KILL_SWITCH_STATES = ["blocked", "released"] as const;
export const USAGE_DAYS_MAX = 90;
export const USAGE_DAYS_DEFAULT = 30;

const micro = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const setBudgetRequestSchema = z
  .object({
    agent_kind: z.enum(LIMIT_AGENT_KINDS),
    period: z.enum(LIMIT_PERIODS),
    limit_micros: micro,
    max_run_micros: micro,
    max_steps: z.number().int().min(1).max(50),
  })
  .strict()
  .refine((b) => b.max_run_micros <= b.limit_micros, { path: ["max_run_micros"], message: "max_run_micros must not exceed limit_micros" });
export type SetBudgetRequest = z.infer<typeof setBudgetRequestSchema>;

export const budgetSchema = z.object({
  id: z.string().uuid(),
  agent_kind: z.enum(LIMIT_AGENT_KINDS),
  period: z.enum(LIMIT_PERIODS),
  limit_micros: micro,
  max_run_micros: micro,
  max_steps: z.number().int().min(1).max(50),
  /** What was spent in the current UTC period (day or month), same currency. */
  spent_micros: micro,
  /** Set by platform staff: the owner can lower the budget but not go above this. Null: no ceiling. */
  ceiling: z.object({ limit_micros: micro, max_run_micros: micro, max_steps: z.number().int().min(1).max(50) }).nullable(),
});
export type Budget = z.infer<typeof budgetSchema>;

export const budgetListSchema = z.object({ currency: z.string().length(3).nullable(), budgets: z.array(budgetSchema) });
export type BudgetList = z.infer<typeof budgetListSchema>;

export const setKillSwitchRequestSchema = z
  .object({
    /** Null (or missing) switches the whole AI of this shop; a kind switches only that agent. */
    agent_kind: z.enum(LIMIT_AGENT_KINDS).nullable().optional(),
    state: z.enum(KILL_SWITCH_STATES),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type SetKillSwitchRequest = z.infer<typeof setKillSwitchRequestSchema>;

export const killSwitchSchema = z.object({
  id: z.string().uuid(),
  agent_kind: z.enum(LIMIT_AGENT_KINDS).nullable(),
  state: z.enum(KILL_SWITCH_STATES),
  reason: z.string(),
  set_at: z.string(),
});
export type KillSwitch = z.infer<typeof killSwitchSchema>;
export const killSwitchListSchema = z.object({ switches: z.array(killSwitchSchema), staff_stopped: z.boolean() });
export type KillSwitchList = z.infer<typeof killSwitchListSchema>;

export const usageQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(USAGE_DAYS_MAX).default(USAGE_DAYS_DEFAULT) }).strict();
export type UsageQuery = z.infer<typeof usageQuerySchema>;

export const usageSchema = z.object({
  days: z.number().int(),
  currency: z.string().length(3).nullable(),
  total_cost_micro: micro,
  total_runs: z.number().int().nonnegative(),
  by_kind: z.array(z.object({ agent_kind: z.string(), runs: z.number().int().nonnegative(), cost_micro: micro, input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() })),
  by_status: z.array(z.object({ status: z.string(), runs: z.number().int().nonnegative() })),
  by_day: z.array(z.object({ day: z.string(), runs: z.number().int().nonnegative(), cost_micro: micro })),
});
export type Usage = z.infer<typeof usageSchema>;
