import type { RunBounds } from "./types.js";

/** Hard ceilings no setting can pass. Steps and tool calls match the checks of `ai_agent_runs` (100). */
export const HARD_LIMITS = {
  maxSteps: 100,
  maxToolCalls: 100,
  maxCallsPerTurn: 10,
  maxTokens: 1_000_000,
  maxWallMs: 15 * 60_000,
} as const;

/** Defaults of docs/05 section 7.1: 6 steps and 10 tool calls. */
export const DEFAULT_BOUNDS = {
  maxSteps: 6,
  maxToolCalls: 10,
  maxCallsPerTurn: 3,
  maxTokens: 20_000,
  maxWallMs: 60_000,
} as const;

function whole(name: string, value: number, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < min)
    throw new RangeError(`bound ${name} must be a whole number of at least ${min}`);
  return Math.min(value, max);
}

/**
 * The bounds of one run. `maxCostMicros` has NO default: the caller passes the run limit of the shop budget (docs/05 section 25), because
 * a run with no cost bound is a run nobody decided about. 0 is allowed and stops the run before its first step. Values above the hard
 * ceilings are cut down; values that are not whole numbers, or below the minimum, throw.
 */
export function resolveBounds(
  input: { maxCostMicros: number } & Partial<Omit<RunBounds, "maxCostMicros">>,
): RunBounds {
  return {
    maxSteps: whole("maxSteps", input.maxSteps ?? DEFAULT_BOUNDS.maxSteps, 1, HARD_LIMITS.maxSteps),
    maxToolCalls: whole(
      "maxToolCalls",
      input.maxToolCalls ?? DEFAULT_BOUNDS.maxToolCalls,
      0,
      HARD_LIMITS.maxToolCalls,
    ),
    maxCallsPerTurn: whole(
      "maxCallsPerTurn",
      input.maxCallsPerTurn ?? DEFAULT_BOUNDS.maxCallsPerTurn,
      1,
      HARD_LIMITS.maxCallsPerTurn,
    ),
    maxTokens: whole(
      "maxTokens",
      input.maxTokens ?? DEFAULT_BOUNDS.maxTokens,
      1,
      HARD_LIMITS.maxTokens,
    ),
    maxWallMs: whole(
      "maxWallMs",
      input.maxWallMs ?? DEFAULT_BOUNDS.maxWallMs,
      1,
      HARD_LIMITS.maxWallMs,
    ),
    maxCostMicros: whole("maxCostMicros", input.maxCostMicros, 0, Number.MAX_SAFE_INTEGER),
  };
}
