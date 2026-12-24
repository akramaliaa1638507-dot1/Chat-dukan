import { toolResultForModel } from "../tools/executor.js";
import type { ToolOutcome } from "../tools/executor.js";
import type {
  AgentMessage,
  EndReason,
  ModelTurn,
  RunCounters,
  RunInput,
  RunResult,
  RunStatus,
} from "./types.js";

/**
 * Phase 33A-3a: the bounded agent loop (docs/05 section 7.1). Pure logic over ports: no database, no gateway, no job, no clock of its own.
 *
 *   before every model call: wall time, stop check (kill switch), steps, cost, tokens
 *   model call -> usage added -> `final`: done | `tools`: bounds again, then each call goes to the executor, in order
 *
 * Every bound ends the run with its own code and `needsHuman`; nothing is retried here. The loop cannot start another run: it has no
 * way to enqueue a job and no tool of this phase can. Tool results come back as data (`toolResultForModel`), never as instructions.
 * A failure to keep the counters (`onProgress` throws) or an executor error ends the run as `failed`: what cannot be recorded stops.
 * The wall time is checked between calls; a call already in flight is cut by the abort signal given to the model port.
 */
export async function runAgentLoop(input: RunInput): Promise<RunResult> {
  const { bounds, model, executor, clock } = input;
  const startedAt = clock.now();
  const history: AgentMessage[] = [...input.history];
  const c: RunCounters = input.resumeFrom
    ? { ...input.resumeFrom }
    : {
        steps: 0,
        toolCalls: input.recordedCalls ?? 0,
        toolAttempts: 0,
        inputTokens: 0,
        outputTokens: 0,
        costMicros: 0,
      };

  const finish = (
    status: RunStatus,
    endReason: EndReason,
    final: string | null = null,
  ): RunResult => ({ ...c, status, endReason, final, needsHuman: status !== "succeeded" });
  const progress = async (): Promise<boolean> => {
    if (!input.onProgress) return true;
    try {
      await input.onProgress({ ...c });
      return true;
    } catch {
      return false;
    }
  };
  const overBudget = (): EndReason | null =>
    c.costMicros >= bounds.maxCostMicros
      ? "max_cost"
      : c.inputTokens + c.outputTokens >= bounds.maxTokens
        ? "max_tokens"
        : null;
  const elapsed = (): number => clock.now() - startedAt;

  for (;;) {
    // 1. Before every model call.
    if (elapsed() >= bounds.maxWallMs) return finish("stopped", "max_wall_time");
    if (input.checkStop) {
      let stop: "blocked" | null;
      try {
        stop = await input.checkStop();
      } catch {
        stop = "blocked";
      }
      if (stop) return finish("stopped", "blocked");
    }
    if (c.steps >= bounds.maxSteps) return finish("stopped", "max_steps");
    const spent = overBudget();
    if (spent) return finish("stopped", spent);

    // 2. The model call.
    c.steps += 1;
    let result;
    try {
      result = await model.next({
        history,
        signal: AbortSignal.timeout(Math.max(1, bounds.maxWallMs - elapsed())),
      });
    } catch {
      return finish("failed", "model_error");
    }
    if (!result.ok)
      return finish(result.status, result.status === "stopped" ? "model_stopped" : "model_error");
    const turn: ModelTurn = result.turn;
    const u = turn.usage;
    if (
      ![u.inputTokens, u.outputTokens, u.costMicros].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      return finish("failed", "bad_model_output");
    c.inputTokens += u.inputTokens;
    c.outputTokens += u.outputTokens;
    c.costMicros += u.costMicros;
    if (!(await progress())) return finish("failed", "record_failed");

    // 3. An answer ends the run (it is accepted even when this step used up the budget: the money is spent and a final answer does nothing).
    if (turn.kind === "final") return finish("succeeded", "completed", turn.text);
    if (turn.calls.length === 0) return finish("failed", "bad_model_output");

    // 4. Tools. A turn that used up the budget does not get to run tools.
    const afterModel = overBudget();
    if (afterModel) return finish("stopped", afterModel);
    history.push({ role: "assistant", text: turn.text });
    let ran = 0;
    for (const call of turn.calls) {
      if (ran >= bounds.maxCallsPerTurn) {
        history.push({
          role: "tool",
          text: "TOOL RESULT (data from the system)\nThis call was skipped: too many tool calls in one step. Ask again in the next step if it is still needed.",
        });
        continue;
      }
      if (elapsed() >= bounds.maxWallMs) return finish("stopped", "max_wall_time");
      if (c.toolAttempts >= bounds.maxToolCalls) return finish("stopped", "max_tool_calls");
      c.toolAttempts += 1;
      ran += 1;

      let outcome: ToolOutcome;
      try {
        outcome = await executor.call({
          shopId: input.shopId,
          agentId: input.agentId,
          runId: input.runId,
          toolKey: call.toolKey,
          input: call.input,
          callIndex: c.toolCalls + 1,
          principal: input.principal,
        });
      } catch {
        return finish("failed", "tool_executor_error");
      }
      if (outcome.seq !== null && outcome.seq > c.toolCalls) c.toolCalls = outcome.seq;
      history.push({ role: "tool", text: toolResultForModel(outcome) });
      if (!(await progress())) return finish("failed", "record_failed");

      if (outcome.status === "refused") {
        if (outcome.reason === "kill_switch" || outcome.reason === "agent_not_active")
          return finish("stopped", "blocked");
        if (outcome.reason === "scope_mismatch") return finish("failed", "scope_violation");
      }
    }
  }
}
