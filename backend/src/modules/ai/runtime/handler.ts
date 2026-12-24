import type { Queryable } from "../../../db/pool.js";
import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxHandler, OutboxJobContext } from "../../../jobs/registry.js";
import type { Principal } from "../tools/access.js";
import type { ToolExecutor } from "../tools/executor.js";
import { runAgentLoop } from "./loop.js";
import type { RunRow, RunStore } from "./run-store.js";
import type { AgentMessage, Clock, EndReason, ModelPort, RunResult, RunStatus } from "./types.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Same as the `retry.maxAttempts` of the registration in worker.ts. On the last try a failure closes the run, so it never blocks its thread. */
export const AGENT_RUN_MAX_ATTEMPTS = 3;

export interface PreparedRun {
  principal: Principal;
  /** System text, the customer or merchant message, whatever the model starts from. Built by the caller of the runtime (33A-3c). */
  history: AgentMessage[];
}

export interface AgentRunDeps {
  store: RunStore;
  executor: ToolExecutor;
  clock: Clock;
  /**
   * Null when there is no model: the run is then closed as stopped (`model_stopped`). May be async (33A-3b-2: it reads the tool grants of the
   * agent through the job transaction). A thrown error is an ordinary failure of the try: retried, and closed on the last try.
   */
  model(ctx: OutboxJobContext, run: RunRow): ModelPort | null | Promise<ModelPort | null>;
  /** The messages and the principal of this run. Null when there is nothing to run any more (the conversation is gone or the AI was turned off): the run is closed as `blocked`. */
  prepare(ctx: OutboxJobContext, run: RunRow): Promise<PreparedRun | null>;
  /** The kill switch question for this agent kind. Fails closed (any problem is `true`). */
  isBlocked(
    q: Queryable,
    target: { shopId: string; agentKind: RunRow["agentKind"] },
  ): Promise<boolean>;
  /** Runs in the SAME transaction as the closing update: hand the conversation to a person, deliver the answer. Wired in 33A-3c. */
  onFinished?(
    q: Queryable,
    run: RunRow,
    result: Readonly<RunResult>,
    ctx: OutboxJobContext,
  ): Promise<void>;
  /**
   * Phase 33A-3c-1: our own check of a final answer BEFORE the run is closed as succeeded. It sees the text and the conversation the model
   * saw (system, user, assistant and tool lines). A reason code turns the run into `stopped` / `unsafe_final` with no text, so nothing
   * unchecked reaches `onFinished`. Absent: no check (tests of the loop only).
   */
  verifyFinal?(text: string, history: readonly AgentMessage[]): string | null;
}

const closed = (status: RunStatus, endReason: EndReason, run: RunRow): RunResult => ({
  ...run.counters,
  status,
  endReason,
  final: null,
  needsHuman: status !== "succeeded",
});

/**
 * Phase 33A-3b-1: the worker side of `agent.run` (docs/05 section 7.1). The run row was created, with the event, by the caller (33A-3c) in
 * one transaction (`enqueueAgentRun`). Order and why:
 *   1. read the run (transaction). Unknown run, other shop or other agent: permanent error. Already finished: nothing to do (a repeated job).
 *      Otherwise count this try (`attempts`);
 *   2. a paused or disabled agent, no model, or nothing to run: close the run as stopped, no cost;
 *   3. the loop (loop.ts) with bounds from the shop budget, the whole run's counters when it is a resume, a kill switch check before every
 *      model call and the counters written after every step. A resumed run is told which calls an earlier try already made: a completed call
 *      is never repeated (the executor also refuses a number twice);
 *   4. close the run and run `onFinished` in the same transaction.
 * A worker shutdown (`signal`) after the loop throws instead of closing: the row is tried again. Any other exception retries, and on the
 * LAST try closes the run as failed (`attempts_exhausted`) so one broken run never blocks its conversation: one running run per thread.
 */
export function createAgentRunHandler(deps: AgentRunDeps): OutboxHandler {
  return async (ctx) => {
    const agentId = ctx.event.payload["agentId"];
    const runId = ctx.event.payload["runId"];
    if (
      typeof agentId !== "string" ||
      !UUID.test(agentId) ||
      typeof runId !== "string" ||
      !UUID.test(runId)
    )
      throw new PermanentJobError("agent.run event without valid ids");

    const run = await ctx.inTx(async (q) => {
      const r = await deps.store.load(q, runId);
      if (!r || r.shopId !== ctx.shopId || r.agentId !== agentId)
        throw new PermanentJobError("agent.run event for an unknown run");
      if (r.status !== "running") return null;
      await deps.store.markAttempt(q, runId);
      return { ...r, attempts: r.attempts + 1 };
    });
    if (!run) return;

    const close = (result: RunResult) =>
      ctx.inTx(async (q) => {
        await deps.store.finish(q, run.id, result);
        if (deps.onFinished) await deps.onFinished(q, run, result, ctx);
      });

    try {
      if (run.agentStatus !== "active") return await close(closed("stopped", "blocked", run));
      const model = await deps.model(ctx, run);
      if (!model) return await close(closed("stopped", "model_stopped", run));
      const prepared = await deps.prepare(ctx, run);
      if (!prepared) return await close(closed("stopped", "blocked", run));

      const bounds = await ctx.inTx((q) => deps.store.bounds(q, run.shopId, run.agentKind));
      const history = [...prepared.history];
      if (run.counters.toolCalls > 0) {
        const calls = await ctx.inTx((q) => deps.store.calls(q, run.id));
        for (const c of calls) {
          history.push({
            role: "tool",
            text: `TOOL RESULT (data from the system)\nAn earlier try of this run already made call ${c.seq} (${c.toolKey}), outcome: ${c.outcome}. Its result is not available. Do not repeat an action that already happened.`,
          });
        }
      }

      // The last history the model saw, for the check of its final answer (the loop returns counters, not the conversation).
      let seen: readonly AgentMessage[] = history;
      const watched: ModelPort = {
        next: (i) => {
          seen = [...i.history];
          return model.next(i);
        },
      };

      let result = await runAgentLoop({
        shopId: run.shopId,
        agentId: run.agentId,
        runId: run.id,
        principal: prepared.principal,
        history,
        resumeFrom: run.counters,
        bounds,
        model: watched,
        executor: deps.executor,
        clock: deps.clock,
        checkStop: async () =>
          (await ctx.inTx((q) =>
            deps.isBlocked(q, { shopId: run.shopId, agentKind: run.agentKind }),
          ))
            ? "blocked"
            : null,
        onProgress: (c) => ctx.inTx((q) => deps.store.progress(q, run.id, c)),
      });
      if (ctx.signal.aborted) throw new Error("the job was aborted; the run will be tried again");
      if (
        result.status === "succeeded" &&
        result.final !== null &&
        deps.verifyFinal &&
        deps.verifyFinal(result.final, seen) !== null
      ) {
        result = {
          ...result,
          status: "stopped",
          endReason: "unsafe_final",
          final: null,
          needsHuman: true,
        };
      }
      await close(result);
    } catch (e) {
      const last = ctx.event.attempts >= AGENT_RUN_MAX_ATTEMPTS;
      if (!(e instanceof PermanentJobError) && !last) throw e;
      await close(closed("failed", "attempts_exhausted", run));
    }
  };
}
