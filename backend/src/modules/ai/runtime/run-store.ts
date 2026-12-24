import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import type { RunBounds, RunCounters, RunResult } from "./types.js";
import { resolveBounds } from "./bounds.js";

/**
 * Phase 33A-3b-1: the SQL of one agent run, on the transaction of a job (actor `system`, shop of the job). Only the run table, the tool
 * call table (read), the agent (read) and the budgets (read). Counters are written with `greatest(...)`: they never go down, which the
 * database also refuses. Every write is `where status = 'running'`: a finished run is never touched again (a repeated job is harmless).
 */
export interface RunRow {
  id: string;
  agentId: string;
  shopId: string;
  agentKind: "customer_chat" | "merchant_assistant" | "company_assistant";
  agentStatus: "active" | "paused" | "disabled";
  status: "running" | "succeeded" | "stopped" | "failed";
  triggerType: string;
  /** The message or event that caused the run (the message id for a customer message). */
  triggerRef: string | null;
  threadKey: string | null;
  /** The person a run acts for (a merchant assistant turn), null for a customer or a schedule. Set when the run is started and never changes. */
  principalUserId: string | null;
  counters: RunCounters;
  attempts: number;
}

export interface RecordedCallView {
  seq: number;
  toolKey: string;
  outcome: string;
}

export interface RunStore {
  load(q: Queryable, runId: string): Promise<RunRow | null>;
  markAttempt(q: Queryable, runId: string): Promise<void>;
  progress(q: Queryable, runId: string, counters: Readonly<RunCounters>): Promise<void>;
  finish(q: Queryable, runId: string, result: Readonly<RunResult>): Promise<void>;
  calls(q: Queryable, runId: string): Promise<RecordedCallView[]>;
  bounds(q: Queryable, shopId: string, agentKind: RunRow["agentKind"]): Promise<RunBounds>;
}

const num = z.coerce.number().int().min(0);
const runRow = z.object({
  id: z.string(),
  agent_id: z.string(),
  shop_id: z.string(),
  agent_kind: z.enum(["customer_chat", "merchant_assistant", "company_assistant"]),
  agent_status: z.enum(["active", "paused", "disabled"]),
  status: z.enum(["running", "succeeded", "stopped", "failed"]),
  trigger_type: z.string(),
  trigger_ref: z.string().nullable(),
  thread_key: z.string().nullable(),
  principal_user_id: z.string().nullable(),
  steps: num,
  tool_calls: num,
  input_tokens: num,
  output_tokens: num,
  cost_micros: num,
  attempts: num,
});
const callRow = z.object({ seq: num, tool_key: z.string(), outcome: z.string() });
const boundsRow = z.object({
  max_run: z.coerce.number().int().min(0).nullable(),
  max_steps: z.coerce.number().int().min(1).nullable(),
});

export const pgRunStore: RunStore = {
  async load(q, runId) {
    const { rows } = await q.query(
      `select r.id, r.agent_id, r.shop_id, r.agent_kind, a.status as agent_status, r.status, r.trigger_type, r.trigger_ref, r.thread_key, r.principal_user_id,
              r.steps, r.tool_calls, r.input_tokens, r.output_tokens, r.cost_micros, r.attempts
         from public.ai_agent_runs r join public.ai_agents a on a.id = r.agent_id
        where r.id = $1`,
      [runId],
    );
    if (!rows[0]) return null;
    const r = runRow.parse(rows[0]);
    if (r.shop_id === null) return null;
    return {
      id: r.id,
      agentId: r.agent_id,
      shopId: r.shop_id,
      agentKind: r.agent_kind,
      agentStatus: r.agent_status,
      status: r.status,
      triggerType: r.trigger_type,
      triggerRef: r.trigger_ref,
      threadKey: r.thread_key,
      principalUserId: r.principal_user_id,
      attempts: r.attempts,
      // Attempts of earlier tries are not stored one by one; the recorded calls are the best lower bound of what was asked for.
      counters: {
        steps: r.steps,
        toolCalls: r.tool_calls,
        toolAttempts: r.tool_calls,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        costMicros: r.cost_micros,
      },
    };
  },
  async markAttempt(q, runId) {
    await q.query(
      "update public.ai_agent_runs set attempts = attempts + 1, last_attempt_at = now() where id = $1 and status = 'running'",
      [runId],
    );
  },
  async progress(q, runId, c) {
    await q.query(
      `update public.ai_agent_runs set steps = greatest(steps, $2), tool_calls = greatest(tool_calls, $3), input_tokens = greatest(input_tokens, $4),
              output_tokens = greatest(output_tokens, $5), cost_micros = greatest(cost_micros, $6)
        where id = $1 and status = 'running'`,
      [runId, c.steps, c.toolCalls, c.inputTokens, c.outputTokens, c.costMicros],
    );
  },
  async finish(q, runId, r) {
    await q.query(
      `update public.ai_agent_runs set status = $2, end_reason = $3, ended_at = now(), steps = greatest(steps, $4), tool_calls = greatest(tool_calls, $5),
              input_tokens = greatest(input_tokens, $6), output_tokens = greatest(output_tokens, $7), cost_micros = greatest(cost_micros, $8)
        where id = $1 and status = 'running'`,
      [
        runId,
        r.status,
        r.endReason,
        r.steps,
        r.toolCalls,
        r.inputTokens,
        r.outputTokens,
        r.costMicros,
      ],
    );
  },
  async calls(q, runId) {
    const { rows } = await q.query(
      "select seq, tool_key, outcome from public.ai_tool_calls where run_id = $1 order by seq",
      [runId],
    );
    return rows.map((r) => {
      const c = callRow.parse(r);
      return { seq: c.seq, toolKey: c.tool_key, outcome: c.outcome };
    });
  },
  async bounds(q, shopId, agentKind) {
    // The run limit and the step limit of the shop's budget rows for this agent kind (the smallest of the periods). No budget row: a cost
    // bound of 0, so the run stops before its first step (the gateway also refuses a shop with no budget).
    const { rows } = await q.query(
      "select min(max_run_micros) as max_run, min(max_steps) as max_steps from public.ai_budgets where scope_type = 'shop' and shop_id = $1 and agent_kind = $2",
      [shopId, agentKind],
    );
    const b = boundsRow.parse(rows[0] ?? { max_run: null, max_steps: null });
    return resolveBounds({
      maxCostMicros: b.max_run ?? 0,
      ...(b.max_steps !== null ? { maxSteps: b.max_steps } : {}),
    });
  },
};
