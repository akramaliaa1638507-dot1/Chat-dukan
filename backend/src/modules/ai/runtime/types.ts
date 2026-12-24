import type { Principal } from "../tools/access.js";
import type { ToolExecutor } from "../tools/executor.js";

/**
 * Phase 33A-3a: the shapes of the bounded agent loop (docs/05 section 7.1). The loop itself is in loop.ts and knows nothing about the
 * database, the gateway or a job: everything it needs comes in through these ports, so it can be tested with a scripted model.
 */

/** How a run ended. `succeeded`: the agent finished. `stopped`: a bound, a switch or the model gateway stopped it. `failed`: something broke. */
export type RunStatus = "succeeded" | "stopped" | "failed";

/** Codes stored in `ai_agent_runs.end_reason` (lowercase letters, digits and underscores, at most 64 characters). */
export const END_REASONS = [
  "completed",
  "max_steps",
  "max_tool_calls",
  "max_tokens",
  "max_wall_time",
  "max_cost",
  "blocked",
  "model_stopped",
  "model_error",
  "bad_model_output",
  "tool_executor_error",
  "scope_violation",
  "record_failed",
  "attempts_exhausted",
  "unsafe_final",
] as const;
export type EndReason = (typeof END_REASONS)[number];

export interface AgentMessage {
  role: "system" | "user" | "assistant" | "tool";
  text: string;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

export type ModelTurn =
  | { kind: "final"; text: string; usage: ModelUsage }
  | {
      kind: "tools";
      text: string;
      calls: { toolKey: string; input: unknown }[];
      usage: ModelUsage;
    };

/** What the model port answers. A refusal of the gateway (blocked, over budget, no route...) is `ok: false` with its own status and a code. */
export type ModelResult =
  { ok: true; turn: ModelTurn } | { ok: false; status: "stopped" | "failed"; reason: string };

export interface ModelPort {
  next(input: { history: readonly AgentMessage[]; signal: AbortSignal }): Promise<ModelResult>;
}

export interface Clock {
  now(): number;
}

/** The numbers of a run so far. Sent to `onProgress` after every model step and every tool call. */
export interface RunCounters {
  steps: number;
  /** Tool calls that got a number and a row in `ai_tool_calls` (what the run record counts). */
  toolCalls: number;
  /** Every tool call the model asked for, including refused and unknown ones (what the bound counts). */
  toolAttempts: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

export interface RunBounds {
  /** Model calls. */
  maxSteps: number;
  /** Tool calls asked for, counted as attempts. */
  maxToolCalls: number;
  /** Tool calls executed from ONE model answer; the others are skipped and the model is told. */
  maxCallsPerTurn: number;
  /** Input plus output tokens of the whole run. */
  maxTokens: number;
  /** Milliseconds, checked before each model call and each tool call. */
  maxWallMs: number;
  /** Micro-units of the shop currency, from the run limit of the shop budget. Checked before each model call and before tools run. */
  maxCostMicros: number;
}

export interface RunInput {
  shopId: string;
  agentId: string;
  runId: string;
  principal: Principal;
  /** The conversation so far (system text, the customer or merchant message, earlier tool results on a resume). */
  history: readonly AgentMessage[];
  /** Calls of this run already recorded (0 for a new run; the recorded count when a crashed run is resumed). */
  recordedCalls?: number;
  /** The counters a crashed run had reached (33A-3b-1). When given they replace the zero start, so bounds count the WHOLE run, not one attempt. */
  resumeFrom?: Readonly<RunCounters>;
  bounds: RunBounds;
  model: ModelPort;
  executor: ToolExecutor;
  clock: Clock;
  /** Asked before every model call. A reason code means stop (a kill switch, a paused agent). A thrown error counts as blocked. */
  checkStop?: () => Promise<"blocked" | null>;
  /** Writes the counters (33A-3b: `ai_agent_runs`). A thrown error ends the run as `record_failed`: counters that cannot be kept stop the run. */
  onProgress?: (counters: Readonly<RunCounters>) => Promise<void>;
}

export interface RunResult extends RunCounters {
  status: RunStatus;
  endReason: EndReason;
  /** The agent's final answer, only for `succeeded`. */
  final: string | null;
  /** True for everything but `succeeded`: a person must look at the conversation (the pipeline hands it to the merchant). */
  needsHuman: boolean;
}
