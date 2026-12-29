import type { Queryable } from "../../../db/pool.js";

/** The SQL of the AI limit routes (phase 33-1). Every statement names the shop; the policies of the tables pin it again. */
export interface BudgetRow { id: string; agent_kind: "customer_chat" | "merchant_assistant"; period: "day" | "month"; limit_micros: string | number; max_run_micros: string | number; max_steps: number; spent_micros: string | number; staff_limit_micros: string | number | null; staff_max_run_micros: string | number | null; staff_max_steps: number | null }
export interface SwitchRow { id: string; agent_kind: "customer_chat" | "merchant_assistant" | null; state: "blocked" | "released"; reason: string; set_at: Date | string }
export interface UsageKindRow { agent_kind: string; runs: string | number; cost_micro: string | number; input_tokens: string | number; output_tokens: string | number }
export interface UsageStatusRow { status: string; runs: string | number }
export interface UsageDayRow { day: string; runs: string | number; cost_micro: string | number }

export interface LimitsRepo {
  currency(q: Queryable, shopId: string): Promise<string | null>;
  listBudgets(q: Queryable, shopId: string): Promise<BudgetRow[]>;
  upsertBudget(q: Queryable, shopId: string, b: { agentKind: string; period: string; limit: number; maxRun: number; maxSteps: number }): Promise<{ id: string }>;
  budgetBefore(q: Queryable, shopId: string, agentKind: string, period: string): Promise<{ limit_micros: string | number; max_run_micros: string | number; max_steps: number } | null>;
  listSwitches(q: Queryable, shopId: string): Promise<SwitchRow[]>;
  staffStopped(q: Queryable, shopId: string): Promise<boolean>;
  switchBefore(q: Queryable, shopId: string, agentKind: string | null): Promise<{ state: string } | null>;
  upsertSwitch(q: Queryable, shopId: string, b: { agentKind: string | null; state: string; reason: string; userId: string }): Promise<{ id: string }>;
  usageByKind(q: Queryable, shopId: string, days: number): Promise<UsageKindRow[]>;
  usageByStatus(q: Queryable, shopId: string, days: number): Promise<UsageStatusRow[]>;
  usageByDay(q: Queryable, shopId: string, days: number): Promise<UsageDayRow[]>;
}

const ZERO = "00000000-0000-0000-0000-000000000000";

export const pgLimitsRepo: LimitsRepo = {
  async currency(q, shopId) {
    const { rows } = await q.query<{ c: string | null }>("select default_currency as c from public.shops where id = $1", [shopId]);
    return rows[0]?.c ?? null;
  },
  async listBudgets(q, shopId) {
    const { rows } = await q.query<BudgetRow>(
      `select b.id, b.agent_kind, b.period, b.limit_micros, b.max_run_micros, b.max_steps, b.staff_limit_micros, b.staff_max_run_micros, b.staff_max_steps,
              coalesce((select sum(r.cost_micro) from public.ai_runs r
                         where r.shop_id = b.shop_id and r.agent_kind = b.agent_kind
                           and r.created_at >= case b.period when 'day' then date_trunc('day', now() at time zone 'utc') at time zone 'utc'
                                                             else date_trunc('month', now() at time zone 'utc') at time zone 'utc' end), 0) as spent_micros
         from public.ai_budgets b where b.scope_type = 'shop' and b.shop_id = $1 order by b.agent_kind, b.period`,
      [shopId],
    );
    return rows;
  },
  async upsertBudget(q, shopId, b) {
    const { rows } = await q.query<{ id: string }>(
      `insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps)
       values ('shop', $1, $2, $3, $4, $5, $6)
       on conflict (scope_type, coalesce(shop_id, '${ZERO}'::uuid), agent_kind, period)
       do update set limit_micros = excluded.limit_micros, max_run_micros = excluded.max_run_micros, max_steps = excluded.max_steps
       returning id`,
      [shopId, b.agentKind, b.period, b.limit, b.maxRun, b.maxSteps],
    );
    return rows[0] as { id: string };
  },
  async budgetBefore(q, shopId, agentKind, period) {
    const { rows } = await q.query<{ limit_micros: string | number; max_run_micros: string | number; max_steps: number }>(
      "select limit_micros, max_run_micros, max_steps from public.ai_budgets where scope_type = 'shop' and shop_id = $1 and agent_kind = $2 and period = $3",
      [shopId, agentKind, period],
    );
    return rows[0] ?? null;
  },
  async listSwitches(q, shopId) {
    const { rows } = await q.query<SwitchRow>(
      "select id, agent_kind, state, reason, set_at from public.ai_kill_switches where scope_type = 'shop' and shop_id = $1 and tool_key is null order by agent_kind nulls first",
      [shopId],
    );
    return rows;
  },
  async staffStopped(q, shopId) {
    const { rows } = await q.query<{ v: boolean | null }>("select private.ai_stopped_by_staff($1) as v", [shopId]);
    return rows[0]?.v === true;
  },
  async switchBefore(q, shopId, agentKind) {
    const { rows } = await q.query<{ state: string }>(
      "select state from public.ai_kill_switches where scope_type = 'shop' and shop_id = $1 and tool_key is null and agent_kind is not distinct from $2",
      [shopId, agentKind],
    );
    return rows[0] ?? null;
  },
  async upsertSwitch(q, shopId, b) {
    const { rows } = await q.query<{ id: string }>(
      `insert into public.ai_kill_switches (scope_type, shop_id, target, agent_kind, tool_key, state, reason, set_by)
       values ('shop', $1, null, $2, null, $3, $4, $5)
       on conflict (scope_type, coalesce(shop_id, '${ZERO}'::uuid), coalesce(target, ''), coalesce(agent_kind, ''), coalesce(tool_key, ''))
       do update set state = excluded.state, reason = excluded.reason, set_by = excluded.set_by, set_at = now()
       returning id`,
      [shopId, b.agentKind, b.state, b.reason, b.userId],
    );
    return rows[0] as { id: string };
  },
  async usageByKind(q, shopId, days) {
    const { rows } = await q.query<UsageKindRow>(
      `select agent_kind, count(*) as runs, coalesce(sum(cost_micro), 0) as cost_micro, coalesce(sum(input_tokens), 0) as input_tokens, coalesce(sum(output_tokens), 0) as output_tokens
         from public.ai_runs where shop_id = $1 and created_at >= now() - make_interval(days => $2) group by agent_kind order by agent_kind`,
      [shopId, days],
    );
    return rows;
  },
  async usageByStatus(q, shopId, days) {
    const { rows } = await q.query<UsageStatusRow>(
      "select status, count(*) as runs from public.ai_runs where shop_id = $1 and created_at >= now() - make_interval(days => $2) group by status order by status",
      [shopId, days],
    );
    return rows;
  },
  async usageByDay(q, shopId, days) {
    const { rows } = await q.query<UsageDayRow>(
      `select to_char(date_trunc('day', created_at at time zone 'utc'), 'YYYY-MM-DD') as day, count(*) as runs, coalesce(sum(cost_micro), 0) as cost_micro
         from public.ai_runs where shop_id = $1 and created_at >= now() - make_interval(days => $2) group by 1 order by 1`,
      [shopId, days],
    );
    return rows;
  },
};
