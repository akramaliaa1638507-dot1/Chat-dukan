/**
 * Phase 24B: the AI gateway contract (docs/05 section 3.1). The gateway is the ONLY caller of a provider adapter.
 * It owns: scope and agent identity, the kill switch (fail closed), the budget check, the route, cost, and one `ai_runs` row.
 * It never stores raw prompt or answer text. Everything it needs from the database comes through the ports below,
 * so the gateway itself is pure code and can be tested with fakes. The real ports (SQL) are in sql-ports.ts and wired in worker.ts.
 */
import type { ZodType } from "zod";
import type { AgentKind, AgentScope } from "@chatdukan/shared";
import type { ProviderKey, Usage, JsonSchema } from "../provider/index.js";
import type { OutputSchemaDef } from "../prompts/output.js";
import type { ActivePrompts, ActivePromptQuery } from "../prompts/types.js";

export type AiCallKind = "structured" | "image";

export interface AiCallContext {
  /** `shop` needs a shopId. `platform` (phase 93) is the platform Company AI only: no shop, agent kind `company_assistant`, platform budget in USD, platform run table. */
  scope: AgentScope;
  agentKind: AgentKind;
  /** The id of the row in ai_agents. */
  agentId: string;
  /** Null for platform scope calls. */
  shopId: string | null;
  /** Correlation id for runs and audit. */
  correlationId: string;
  /** Phase 33-2B-1: the conversation this call belongs to, when there is one. It is only used to count calls per conversation and is written to the run row. */
  conversationId?: string | null;
}

export interface AiCallInput<T> {
  ctx: AiCallContext;
  /** A route name, for example "intent_extraction". The model names live in data (ai_routes), never in code. */
  route: string;
  kind: AiCallKind;
  system: string;
  user: string;
  schema: JsonSchema;
  schemaName: string;
  maxOutputTokens: number;
  /** Our own validation of the provider's JSON. */
  validator: ZodType<T>;
  /** Required when kind is "image", and only then. */
  image?: { mime: "image/jpeg" | "image/png" | "image/webp"; base64: string };
}

/**
 * A call whose system text comes from the ACTIVE prompt version (phase 25B), not from the caller. The caller names the task and the
 * answer format it expects (`output`); the gateway finds the active shared prompt and the shop's own one, refuses when there is none
 * or when a prompt names another format, and writes which versions were used in the run row.
 */
export interface PromptCallInput<T> {
  ctx: AiCallContext;
  route: string;
  kind: AiCallKind;
  /** The prompt task, for example `customer_reply`. Same shape as a route name. */
  task: string;
  output: OutputSchemaDef<T>;
  user: string;
  maxOutputTokens: number;
  image?: { mime: "image/jpeg" | "image/png" | "image/webp"; base64: string };
}

export interface RouteTargetRow {
  provider: ProviderKey;
  model: string;
}

export interface RouteRow {
  primary: RouteTargetRow;
  /** Already checked by the database: active, provider enabled, vision when the route needs it. A bad fallback is simply null. */
  fallback: RouteTargetRow | null;
  /** Agent kinds allowed to use this route. Empty means none. */
  allowedKinds: readonly AgentKind[];
  /** The route needs a model with vision (image calls). */
  needsVision: boolean;
}

export interface ModelPrice {
  /** Money in micro-units per one million tokens, integers only (no float money). */
  inputPerMillionMicro: number;
  outputPerMillionMicro: number;
  currency: string;
  /**
   * Phase 31A: micro-units per minute of audio. Absent or null means no audio price: an audio call to this model is refused before any
   * money is spent. Integer money only.
   */
  audioPerMinuteMicro?: number | null;
}

export type RunStatus = "ok" | "blocked" | "over_budget" | "scope_denied" | "no_route" | "no_prompt" | "provider_failed" | "bad_output";

export interface RunRecord {
  correlationId: string;
  conversationId?: string | null;
  scope: AgentScope;
  agentKind: AgentKind;
  agentId: string;
  shopId: string | null;
  route: string;
  status: RunStatus;
  provider: ProviderKey | null;
  model: string | null;
  routeUsed: "primary" | "fallback" | null;
  attempts: number;
  inputTokens: number;
  outputTokens: number;
  costMicro: number;
  currency: string | null;
  durationMs: number;
  /** Reason codes only (for example "rate_limit"). Never provider text. */
  errorReason: string | null;
  /** Phase 25B: the ids of the prompt versions used (null for a call that carries its own system text, or when none was found). */
  sharedPromptId: string | null;
  shopPromptId: string | null;
  /** True for the one repair attempt after an answer that failed our validation. */
  isRepair: boolean;
  /** Phase 31A: the audio length the cost was computed from, in seconds (an estimate). Absent or 0 for a text call. */
  audioSeconds?: number;
}

/** An audio route: the same shape as a text route without the vision flag (phase 31A). Both targets can hear. */
export type AudioRouteRow = Omit<RouteRow, "needsVision">;

export interface TranscribeCallInput {
  ctx: AiCallContext;
  /** A route name of an audio route (for example \"voice_transcribe\"). The model names live in data. */
  route: string;
  audio: { mime: string; filename: string; bytes: Uint8Array };
  /** An ISO 639-1 code when the customer's language is known. Advisory. */
  languageHint?: string;
}

export type TranscribeOutcome =
  | { ok: true; text: string; costMicro: number; audioSeconds: number; provider: ProviderKey; model: string; routeUsed: "primary" | "fallback" }
  | { ok: false; status: Exclude<RunStatus, "ok">; reason: string };

export interface BudgetAnswer {
  allowed: boolean;
  /** The currency of the shop's budget. Prices in another currency are refused before any call. */
  currency: string | null;
}

/**
 * Phase 33-2A: what one call may cost, read from the shop's budget rows for the agent kind (all periods together).
 * `maxRunMicros`: the smallest `max_run_micros` of the rows. `remainingMicros`: the smallest `limit_micros - spent` of the rows (never below 0).
 * Null means there is no row to read (the budget check has already refused a shop without a budget).
 */
export interface RunLimits {
  maxRunMicros: number | null;
  remainingMicros: number | null;
}

/** Phase 33-2B-1: the answer of the call rate check. `reason` says which limit is used up. */
export interface RateAnswer {
  allowed: boolean;
  reason: "shop_rate" | "conversation_rate" | null;
  /** Phase 33-2B-2: true when the shop was refused so often in the last minutes that the AI of this agent kind should be paused by itself. */
  pause?: boolean;
}

export interface GatewayPorts {
  /** Fail closed: any doubt or error must return true (blocked). Backed by `isAiBlocked` of phase 8A. */
  isBlocked(ctx: AiCallContext): Promise<boolean>;
  /** `allowed` true only when a budget exists for the shop and agent kind and none of its periods is used up. A failing check returns allowed false. */
  budget(ctx: AiCallContext): Promise<BudgetAnswer>;
  /**
   * Phase 33-2B-1: how many calls this shop made in the last minute and this conversation in the last hour, against the limits of the
   * environment. Optional so that a fake without it keeps working (no rate check then). When it is present, an error from it refuses the call.
   */
  rate?(ctx: AiCallContext): Promise<RateAnswer>;
  /**
   * Phase 33-2B-2: turns the shop's kill switch for this agent kind ON (the automatic pause). Only ON, never off: a human releases it.
   * Optional. An error from it is ignored by the gateway (the call is refused either way).
   */
  pause?(ctx: AiCallContext): Promise<void>;
  /**
   * Phase 33-2A: the limits for the estimate check. Optional so that a fake without it keeps working (no estimate check then).
   * When it is present, an error from it refuses the call (fail closed).
   */
  limits?(ctx: AiCallContext): Promise<RunLimits>;
  getRoute(name: string): Promise<RouteRow | null>;
  /** `currency` is the budget's currency: a USD price is converted to it when staff entered a rate (phase 271). */
  getPrice(provider: ProviderKey, model: string, currency?: string): Promise<ModelPrice | null>;
  /** Phase 31A: an audio route, or null. Optional so that a text-only fake keeps working; without it every audio call is refused (`no_audio_route`). */
  getAudioRoute?(name: string): Promise<AudioRouteRow | null>;
  /** Phase 25B: the active prompts of a task. Null on any doubt (fail closed: the gateway then refuses the call). */
  getActivePrompts(query: ActivePromptQuery): Promise<ActivePrompts | null>;
  /** Writes ONE row. The gateway ignores a failure here (the answer to the caller does not depend on the log). */
  recordRun(r: RunRecord): Promise<void>;
  now(): number;
}

export type GatewayOutcome<T> =
  | { ok: true; data: T; usage: Usage; costMicro: number; provider: ProviderKey; model: string; routeUsed: "primary" | "fallback" }
  | { ok: false; status: Exclude<RunStatus, "ok">; reason: string };
