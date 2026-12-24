import { z } from "zod";
import { EVAL_OUTCOMES, PROMPT_STATUSES } from "../prompts.js";

/**
 * Prompts of a shop (phase 25C): `/v1/shops/:shopId/ai/prompts`. Reading, writing drafts, sending a draft to evaluation and
 * taking it back to editing need `ai.manage`; approving, activating (also a rollback) and retiring need `ai.approve`.
 * Only prompts of this shop: the shared prompts of the platform are not on this API. Bodies are strict; no shop id and no user id
 * is ever read from a body.
 */
export const PROMPT_TASK_PATTERN = /^[a-z0-9_]{1,64}$/;
export const PROMPT_SCHEMA_KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
export const PROMPT_CONTENT_MAX = 20000;
/** A shop writes prompts only for its two shop agents. The company assistant is platform scope. */
export const SHOP_PROMPT_AGENT_KINDS = ["customer_chat", "merchant_assistant"] as const;

export const createPromptRequestSchema = z
  .object({
    task: z.string().regex(PROMPT_TASK_PATTERN),
    agent_kind: z.enum(SHOP_PROMPT_AGENT_KINDS),
    content: z.string().min(1).max(PROMPT_CONTENT_MAX),
    output_schema_key: z.string().regex(PROMPT_SCHEMA_KEY_PATTERN),
  })
  .strict();
export type CreatePromptRequest = z.infer<typeof createPromptRequestSchema>;

export const updatePromptRequestSchema = z
  .object({
    content: z.string().min(1).max(PROMPT_CONTENT_MAX).optional(),
    output_schema_key: z.string().regex(PROMPT_SCHEMA_KEY_PATTERN).optional(),
  })
  .strict()
  .refine((b) => b.content !== undefined || b.output_schema_key !== undefined, {
    message: "Send content or output_schema_key",
  });
export type UpdatePromptRequest = z.infer<typeof updatePromptRequestSchema>;

export const retirePromptRequestSchema = z
  .object({ reason: z.string().trim().min(1).max(300) })
  .strict();
export type RetirePromptRequest = z.infer<typeof retirePromptRequestSchema>;

export const promptVersionSummarySchema = z.object({
  id: z.string().uuid(),
  task: z.string(),
  agent_kind: z.enum(SHOP_PROMPT_AGENT_KINDS),
  version: z.number().int().positive(),
  status: z.enum(PROMPT_STATUSES),
  output_schema_key: z.string(),
  content_hash: z.string(),
  created_at: z.string(),
  approved_at: z.string().nullable(),
  activated_at: z.string().nullable(),
  retired_at: z.string().nullable(),
  retired_reason: z.string().nullable(),
  previous_version_id: z.string().uuid().nullable(),
});
export type PromptVersionSummary = z.infer<typeof promptVersionSummarySchema>;

export const promptListSchema = z.object({ prompts: z.array(promptVersionSummarySchema) });
export type PromptList = z.infer<typeof promptListSchema>;

export const promptEvalRunSchema = z.object({
  id: z.string().uuid(),
  outcome: z.enum(EVAL_OUTCOMES),
  eval_set_key: z.string(),
  threshold_milli: z.number().int(),
  cases_total: z.number().int(),
  cases_passed: z.number().int(),
  score_milli: z.number().int(),
  error_reason: z.string().nullable(),
  created_at: z.string(),
  finished_at: z.string().nullable(),
});
export type PromptEvalRun = z.infer<typeof promptEvalRunSchema>;

export const promptVersionDetailSchema = promptVersionSummarySchema.extend({
  content: z.string(),
  eval_runs: z.array(promptEvalRunSchema),
});
export type PromptVersionDetail = z.infer<typeof promptVersionDetailSchema>;
