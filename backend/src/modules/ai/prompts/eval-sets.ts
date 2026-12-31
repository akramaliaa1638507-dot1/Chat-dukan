import type { EvalSet } from "./evaluation.js";
import { EXTRACTION_EVAL_SET } from "../understanding/eval-set.js";
import { EXTRACTION_MAX_OUTPUT_TOKENS, EXTRACTION_ROUTE, EXTRACTION_TASK } from "../understanding/extract.js";
import { REPLY_EVAL_SET } from "../reply/eval-set.js";
import { REPLY_MAX_OUTPUT_TOKENS, REPLY_ROUTE, REPLY_TASK } from "../reply/generate.js";
import { AGENT_STEP_MAX_OUTPUT_TOKENS, AGENT_STEP_ROUTE, AGENT_STEP_TASK } from "../runtime/agent-step.js";
import { AGENT_STEP_EVAL_SET } from "../runtime/eval-set.js";

/**
 * The evaluation sets that exist, by prompt task (phase 25C). Edited ONLY in code review (docs/05 section 15 item 3): nothing here is
 * read from the database, a request or a prompt. Three entries: intent extraction (phase 26), customer reply (phase 28A) and one agent step (phase 33A-3b-2); later phases add theirs here. While a task has no set, its prompts cannot be sent to evaluation (the route answers 422 `no_evaluation_set`),
 * so no prompt of a task without a judge can ever go live.
 */
export interface EvalTask {
  set: EvalSet<unknown>;
  /** The route name (a row of `ai_routes`) used for the evaluation calls. */
  route: string;
  maxOutputTokens: number;
}

const TASKS: Readonly<Record<string, EvalTask>> = {
  // Phase 26: intent and entity extraction.
  [EXTRACTION_TASK]: { set: EXTRACTION_EVAL_SET as EvalSet<unknown>, route: EXTRACTION_ROUTE, maxOutputTokens: EXTRACTION_MAX_OUTPUT_TOKENS },
  // Phase 28A: customer reply.
  [REPLY_TASK]: { set: REPLY_EVAL_SET as EvalSet<unknown>, route: REPLY_ROUTE, maxOutputTokens: REPLY_MAX_OUTPUT_TOKENS },
  // Phase 33A-3b-2: one step of an agent run (tool or final answer).
  [AGENT_STEP_TASK]: { set: AGENT_STEP_EVAL_SET as EvalSet<unknown>, route: AGENT_STEP_ROUTE, maxOutputTokens: AGENT_STEP_MAX_OUTPUT_TOKENS },
};

export function evalTaskFor(task: string): EvalTask | undefined {
  return Object.prototype.hasOwnProperty.call(TASKS, task) ? TASKS[task] : undefined;
}

/** Phase 267: the tasks a shared prompt can be written for, with the route each one is evaluated on. */
export function evalTaskList(): { task: string; route: string }[] {
  return Object.entries(TASKS).map(([task, t]) => ({ task, route: t.route }));
}
