-- Phase 90 (old name 33D part 2), migration 40: the `platform_ops` views of the early Company AI reports (docs/05 section 9.7 item 2, docs/01 17.3).
-- Forward-only. Written without a database: NOT run. What it does:
--   1. Creates the minimal set of views, all CLASS A data only: counts, sums, tokens, cost estimates, durations, states, ages. Never a message,
--      a customer, an order, a payment, a product, a phone number, an email, a payload, a free-text reason or note, or the person who entered a cost.
--   2. Gives the platform AI role `app_platform_ai` SELECT on these views and nothing else. It still has no right on any table and no usage on
--      `private`. A view runs with the rights of its owner (the migration role), so the role reads the aggregate and never the table under it.
--      This relies on the owner bypassing row security (the migration role of Supabase does); the SQL test checks the figures come back.
--   3. Nothing else changes: no table, no function, no policy.
-- Provider health has no view of its own: it is the status, provider, model and route columns of `ai_usage_daily`.
-- Days are UTC days. Cost is an ESTIMATE from token counts times the price table (docs/05 section 9.7 item 4), in millionths of the currency.

create view platform_ops.ai_usage_daily with (security_barrier = true) as
select
  (r.created_at at time zone 'utc')::date as day,
  r.agent_kind,
  r.status,
  r.provider,
  r.model,
  r.route_used,
  r.currency,
  count(*)::bigint as runs,
  count(distinct r.shop_id)::bigint as shops,
  sum(r.attempts)::bigint as attempts,
  count(*) filter (where r.is_repair)::bigint as repair_runs,
  sum(r.input_tokens)::bigint as input_tokens,
  sum(r.output_tokens)::bigint as output_tokens,
  sum(r.audio_seconds)::bigint as audio_seconds,
  sum(r.cost_micro)::bigint as cost_micro,
  round(avg(r.duration_ms))::bigint as avg_duration_ms,
  round(percentile_cont(0.95) within group (order by r.duration_ms))::bigint as p95_duration_ms
from public.ai_runs r
group by 1, r.agent_kind, r.status, r.provider, r.model, r.route_used, r.currency;

-- The one view with a shop id (docs/05 section 9.2: per-shop lines for cost, usage and failure figures only). A shop id is an identifier, not a name.
create view platform_ops.ai_cost_by_shop_daily with (security_barrier = true) as
select
  (r.created_at at time zone 'utc')::date as day,
  r.shop_id,
  r.agent_kind,
  r.currency,
  count(*)::bigint as runs,
  count(*) filter (where r.status in ('provider_failed', 'bad_output', 'no_route'))::bigint as failed_runs,
  count(*) filter (where r.status in ('over_budget', 'blocked', 'scope_denied'))::bigint as stopped_runs,
  sum(r.input_tokens)::bigint as input_tokens,
  sum(r.output_tokens)::bigint as output_tokens,
  sum(r.cost_micro)::bigint as cost_micro
from public.ai_runs r
group by 1, r.shop_id, r.agent_kind, r.currency;

create view platform_ops.agent_runs_daily with (security_barrier = true) as
select
  (a.started_at at time zone 'utc')::date as day,
  a.scope_type,
  a.agent_kind,
  a.trigger_type,
  a.status,
  a.end_reason,
  count(*)::bigint as runs,
  sum(a.steps)::bigint as steps,
  sum(a.tool_calls)::bigint as tool_calls,
  sum(a.attempts)::bigint as attempts,
  sum(a.input_tokens)::bigint as input_tokens,
  sum(a.output_tokens)::bigint as output_tokens,
  sum(a.cost_micros)::bigint as cost_micros
from public.ai_agent_runs a
group by 1, a.scope_type, a.agent_kind, a.trigger_type, a.status, a.end_reason;

-- Budgets and kill switches: the state, not the reason (a reason is free text written by staff) and not who set it.
create view platform_ops.ai_budgets_state with (security_barrier = true) as
select b.scope_type, b.shop_id, b.agent_kind, b.period, b.limit_micros, b.max_run_micros, b.max_steps
from public.ai_budgets b;

create view platform_ops.ai_kill_switches_state with (security_barrier = true) as
select k.scope_type, k.shop_id, k.target, k.agent_kind, k.tool_key, k.state, k.set_at
from public.ai_kill_switches k;

-- Queue depth, retries and dead letters by event type and state; ages in seconds. No payload, no error text, no shop.
create view platform_ops.job_queue_state with (security_barrier = true) as
select
  o.event_type,
  o.status,
  count(*)::bigint as events,
  count(*) filter (where o.attempts > 1)::bigint as retried,
  max(o.attempts)::bigint as max_attempts,
  floor(extract(epoch from (now() - min(o.created_at))))::bigint as oldest_age_seconds
from private.outbox_events o
group by o.event_type, o.status;

-- Webhook events by provider and state. No payload, no external account, no event body.
create view platform_ops.webhook_event_state with (security_barrier = true) as
select
  w.provider_key,
  w.status,
  count(*)::bigint as events,
  count(*) filter (where w.attempts > 1)::bigint as retried,
  floor(extract(epoch from (now() - min(w.received_at))))::bigint as oldest_age_seconds
from private.webhook_events w
group by w.provider_key, w.status;

-- Costs entered by hand (phase 89): only the current row of each entry, and neither the note nor who entered it.
create view platform_ops.cost_entries_current with (security_barrier = true) as
select c.period_month, c.category, c.vendor, c.amount_minor, c.currency, c.entered_at
from public.platform_cost_entries c
where c.superseded_by is null;

-- ---------------------------------------------------------------- rights: SELECT for the platform AI role on exactly these views

revoke all on
  platform_ops.ai_usage_daily, platform_ops.ai_cost_by_shop_daily, platform_ops.agent_runs_daily, platform_ops.ai_budgets_state,
  platform_ops.ai_kill_switches_state, platform_ops.job_queue_state, platform_ops.webhook_event_state, platform_ops.cost_entries_current
  from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select on
  platform_ops.ai_usage_daily, platform_ops.ai_cost_by_shop_daily, platform_ops.agent_runs_daily, platform_ops.ai_budgets_state,
  platform_ops.ai_kill_switches_state, platform_ops.job_queue_state, platform_ops.webhook_event_state, platform_ops.cost_entries_current
  to app_platform_ai;

-- Supabase may place pg_stat_statements metadata in the extensions schema. The platform AI
-- must not inherit read access to extension/system statistics through a PUBLIC ACL.
do $$
begin
  if to_regclass('extensions.pg_stat_statements_info') is not null then
    execute 'revoke all on table extensions.pg_stat_statements_info from public, anon, authenticated, app_api, app_worker, app_platform_ai';
  end if;
end
$$;
