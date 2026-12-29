import { z } from "zod";

/** Phases 267: platform staff set shared prompts, AI models and routes. */
const reason = z.string().trim().min(1).max(300);
const price = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const provider = z.enum(["openai", "anthropic", "gemini"]);
const model = z.string().trim().min(1).max(100);
const taskName = z.string().regex(/^[a-z0-9_]{1,64}$/);
const kind = z.enum(["customer_chat", "merchant_assistant", "company_assistant", "logistics_exception"]);
const status = z.enum(["draft", "evaluating", "approved", "active", "retired"]);

export const adminAiModelSchema = z.object({
  provider, model, input_per_million_micro: price, output_per_million_micro: price, audio_per_minute_micro: price.nullable(), currency: z.string().regex(/^[A-Z]{3}$/),
  supports_structured: z.boolean(), supports_vision: z.boolean(), supports_audio: z.boolean(), active: z.boolean(),
}).strict();
export const adminAiModelRequestSchema = adminAiModelSchema.extend({ reason }).strict();

export const adminAiRouteSchema = z.object({
  name: taskName, primary_provider: provider, primary_model: model, fallback_provider: provider.nullable(), fallback_model: model.nullable(),
  allowed_kinds: z.array(kind), needs_vision: z.boolean(), active: z.boolean(),
}).strict();
export const adminAiRouteRequestSchema = adminAiRouteSchema.extend({ reason }).strict()
  .refine((r) => (r.fallback_provider === null) === (r.fallback_model === null), { path: ["fallback_model"], message: "fallback needs both provider and model" });

export const adminAiSetupSchema = z.object({ models: z.array(adminAiModelSchema), routes: z.array(adminAiRouteSchema) }).strict();
export type AdminAiSetup = z.infer<typeof adminAiSetupSchema>;

const summary = { id: z.string().uuid(), task: z.string(), agent_kind: kind, version: z.number().int(), status, output_schema_key: z.string(), updated_at: z.string() };
export const adminPromptListSchema = z.object({ tasks: z.array(z.object({ task: z.string(), route: z.string() }).strict()), prompts: z.array(z.object(summary).strict()) }).strict();
export type AdminPromptList = z.infer<typeof adminPromptListSchema>;
export const adminPromptDetailSchema = z.object({
  ...summary, content: z.string(),
  runs: z.array(z.object({ outcome: z.enum(["pending", "passed", "failed", "error"]), cases_total: z.number().int(), cases_passed: z.number().int(), score_milli: z.number().int(), threshold_milli: z.number().int(), error_reason: z.string().nullable(), created_at: z.string() }).strict()),
}).strict();
export type AdminPromptDetail = z.infer<typeof adminPromptDetailSchema>;
export const adminPromptCreateSchema = z.object({ task: taskName, agent_kind: kind, content: z.string().min(1).max(20000), reason }).strict();
export const adminPromptChangeSchema = z.object({ action: z.enum(["edit", "submit", "revise", "approve", "activate", "retire"]), content: z.string().min(1).max(20000).optional(), reason }).strict()
  .refine((c) => (c.action === "edit") === (c.content !== undefined), { path: ["content"], message: "content goes with edit only" });
export const adminPromptSavedSchema = z.object({ id: z.string().uuid(), status }).strict();
export type AdminAiModelRequest = z.infer<typeof adminAiModelRequestSchema>;
export type AdminAiRouteRequest = z.infer<typeof adminAiRouteRequestSchema>;

/** Phase 270: the platform agent that runs prompt checks and company reports. */
export const adminPlatformAgentSchema = z.object({ status: z.enum(["active", "paused", "disabled"]) }).strict();
export type AdminPlatformAgent = z.infer<typeof adminPlatformAgentSchema>;
export const adminPlatformAgentRequestSchema = z.object({ active: z.boolean(), reason }).strict();
export type AdminPlatformAgentRequest = z.infer<typeof adminPlatformAgentRequestSchema>;

/** Phase 271: how much 1 USD is in another currency, in millionths. */
export const adminFxRatesSchema = z.object({ rates: z.array(z.object({ currency: z.string(), per_usd_micro: z.number().int().positive(), updated_at: z.string() }).strict()) }).strict();
export type AdminFxRates = z.infer<typeof adminFxRatesSchema>;
export const adminFxRateRequestSchema = z.object({ currency: z.string().regex(/^[A-Z]{3}$/).refine((c) => c !== "USD"), per_usd_micro: z.number().int().min(1).max(100_000_000_000), reason }).strict();
export type AdminFxRateRequest = z.infer<typeof adminFxRateRequestSchema>;
