import type { Queryable } from "../../../db/pool.js";
import type {
  AgentRunsRow,
  AiCostShopRow,
  AiUsageRow,
  BudgetStateRow,
  CostEntryRow,
  JobQueueRow,
  KillSwitchStateRow,
  PlatformOpsSource,
  WebhookStateRow,
} from "./types.js";
import { monthStart } from "./period.js";

/** More rows than this from one view means the figures would be partial: the report is refused, never built from part of the data. */
export const MAX_INPUT_ROWS = 20_000;

export class ReportInputTooLarge extends Error {
  constructor(readonly view: string) {
    super(`report input too large: ${view}`);
  }
}

// The SQL of the report builders. Fixed text, no value is ever put into it, and it names ONLY the eight platform_ops views (migration 40).
// The connection that runs it is the one of `app_platform_ai` (a later phase): that role can read these views and no table.
const COLS = {
  ai_usage_daily:
    "to_char(day, 'YYYY-MM-DD') as day, agent_kind, status, provider, model, route_used, currency, runs, shops, attempts, repair_runs, input_tokens, output_tokens, audio_seconds, cost_micro, avg_duration_ms, p95_duration_ms",
  ai_cost_by_shop_daily:
    "to_char(day, 'YYYY-MM-DD') as day, shop_id, agent_kind, currency, runs, failed_runs, stopped_runs, input_tokens, output_tokens, cost_micro",
  agent_runs_daily:
    "to_char(day, 'YYYY-MM-DD') as day, scope_type, agent_kind, trigger_type, status, end_reason, runs, steps, tool_calls, attempts, input_tokens, output_tokens, cost_micros",
} as const;

export function createPlatformOpsSource(
  q: Queryable,
  maxRows: number = MAX_INPUT_ROWS,
): PlatformOpsSource {
  async function read<R extends object>(
    view: string,
    sql: string,
    values: unknown[],
  ): Promise<R[]> {
    const { rows } = await q.query<R & Record<string, unknown>>(
      `${sql} limit ${Number(maxRows) + 1}`,
      values,
    );
    if (rows.length > maxRows) throw new ReportInputTooLarge(view);
    return rows;
  }
  return {
    aiUsageDaily: (p) =>
      read<AiUsageRow>(
        "ai_usage_daily",
        `select ${COLS.ai_usage_daily} from platform_ops.ai_usage_daily where day between $1::date and $2::date order by 1, 2, 3, 4, 5, 6, 7`,
        [p.start, p.end],
      ),
    aiCostByShopDaily: (p) =>
      read<AiCostShopRow>(
        "ai_cost_by_shop_daily",
        `select ${COLS.ai_cost_by_shop_daily} from platform_ops.ai_cost_by_shop_daily where day between $1::date and $2::date order by 1, 2, 3, 4`,
        [p.start, p.end],
      ),
    agentRunsDaily: (p) =>
      read<AgentRunsRow>(
        "agent_runs_daily",
        `select ${COLS.agent_runs_daily} from platform_ops.agent_runs_daily where day between $1::date and $2::date order by 1, 2, 3, 4, 5, 6`,
        [p.start, p.end],
      ),
    budgetsState: () =>
      read<BudgetStateRow>(
        "ai_budgets_state",
        "select scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps from platform_ops.ai_budgets_state order by 1, 2, 3, 4",
        [],
      ),
    killSwitchesState: () =>
      read<KillSwitchStateRow>(
        "ai_kill_switches_state",
        "select scope_type, shop_id, target, agent_kind, tool_key, state, set_at::text as set_at from platform_ops.ai_kill_switches_state order by 1, 2, 3, 4, 5",
        [],
      ),
    jobQueueState: () =>
      read<JobQueueRow>(
        "job_queue_state",
        "select event_type, status, events, retried, max_attempts, oldest_age_seconds from platform_ops.job_queue_state order by 1, 2",
        [],
      ),
    webhookEventState: () =>
      read<WebhookStateRow>(
        "webhook_event_state",
        "select provider_key, status, events, retried, oldest_age_seconds from platform_ops.webhook_event_state order by 1, 2",
        [],
      ),
    // Costs are kept per month: every month the period touches.
    costEntriesCurrent: (p) =>
      read<CostEntryRow>(
        "cost_entries_current",
        "select to_char(period_month, 'YYYY-MM-DD') as period_month, category, vendor, amount_minor, currency, entered_at::text as entered_at from platform_ops.cost_entries_current where period_month between $1::date and $2::date order by 1, 2, 3, 4",
        [monthStart(p.start), monthStart(p.end)],
      ),
  };
}
