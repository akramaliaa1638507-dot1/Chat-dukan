-- Phase 92 (old name 33D part 4a), migration 41: where the platform Company AI records its own AI calls, and how its budget is checked.
-- Forward-only. Written without a database: NOT run. What it does:
--   1. `public.platform_ai_runs`: one row per AI call of the platform Company AI (the report narrative). `ai_runs` needs a shop and the platform has none
--      (brief item 411 point 1), so the platform gets its own table with the same figures and no shop. Closed to every backend role like the other
--      platform tables; written only through one worker-only function. Append only (no change; a delete only after 12 months, for the purge job).
--   2. `private.record_platform_ai_run(...)`: the only way to write it. Security definer, system or AI actor only, the agent must be the platform
--      `company_assistant`.
--   3. `private.ai_platform_budget_check(kind)`: the platform twin of `private.ai_budget_check`. Budget rows of scope `platform`, fail closed
--      (no budget row means refused). The currency of the platform budget is USD (decision to confirm, brief item 413): only USD cost is counted,
--      so the gateway must refuse a platform call whose model price is not in USD (phase 93).
--   4. `platform_ops.ai_usage_daily` is replaced so that platform calls appear in it (agent kind `company_assistant`, shops 0). Same columns,
--      same types, same rights (create or replace keeps them). The per-shop cost view stays shop only.
-- The platform kill switch needs nothing new: `private.ai_is_blocked(null, 'company_assistant', null)` already answers it (migration 6).

-- ---------------------------------------------------------------- 1. platform_ai_runs

create table public.platform_ai_runs (
  id uuid primary key default gen_random_uuid(),
  correlation_id text not null check (char_length(correlation_id) between 1 and 100),
  agent_id uuid not null references public.ai_agents (id) on delete restrict,
  route text not null check (char_length(route) between 1 and 64),
  status text not null check (status in ('ok', 'blocked', 'over_budget', 'scope_denied', 'no_route', 'provider_failed', 'bad_output')),
  provider text check (provider is null or provider in ('openai', 'anthropic', 'gemini')),
  model text check (model is null or char_length(model) <= 100),
  route_used text check (route_used is null or route_used in ('primary', 'fallback')),
  attempts int not null default 0 check (attempts >= 0),
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  cost_micro bigint not null default 0 check (cost_micro >= 0),
  currency text check (currency is null or char_length(currency) = 3),
  duration_ms int not null default 0 check (duration_ms >= 0),
  error_reason text check (error_reason is null or char_length(error_reason) <= 64),
  created_at timestamptz not null default now()
);
create index platform_ai_runs_created on public.platform_ai_runs (created_at);

create function private.platform_ai_runs_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Only the 12 month retention (a later phase) may remove a row.
    if old.created_at >= now() - interval '12 months' then
      raise exception 'a platform AI run is kept for 12 months' using errcode = 'CD064';
    end if;
    return old;
  end if;
  if tg_op = 'TRUNCATE' then
    raise exception 'platform AI runs are not truncated' using errcode = 'CD064';
  end if;
  raise exception 'a platform AI run is never changed' using errcode = 'CD061';
end
$$;
revoke all on function private.platform_ai_runs_guard() from public;
create trigger platform_ai_runs_guard before update or delete on public.platform_ai_runs
  for each row execute function private.platform_ai_runs_guard();
create trigger platform_ai_runs_no_truncate before truncate on public.platform_ai_runs
  for each statement execute function private.platform_ai_runs_guard();

alter table public.platform_ai_runs enable row level security;
revoke all on public.platform_ai_runs from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- ---------------------------------------------------------------- 2. the one write path

create function private.record_platform_ai_run(
  p_correlation text, p_agent uuid, p_route text, p_status text, p_provider text, p_model text, p_route_used text,
  p_attempts int, p_input_tokens int, p_output_tokens int, p_cost_micro bigint, p_currency text, p_duration_ms int, p_error_reason text
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if private.current_actor_type() not in ('system', 'ai') then
    raise exception 'platform AI runs are recorded by the system or the platform agent only' using errcode = 'CD060';
  end if;
  if not exists (select 1 from public.ai_agents a where a.id = p_agent and a.scope_type = 'platform' and a.kind = 'company_assistant') then
    raise exception 'a platform AI run belongs to the platform Company AI agent' using errcode = 'CD065';
  end if;
  insert into public.platform_ai_runs (correlation_id, agent_id, route, status, provider, model, route_used, attempts, input_tokens, output_tokens, cost_micro, currency, duration_ms, error_reason)
  values (p_correlation, p_agent, p_route, p_status, p_provider, p_model, p_route_used, p_attempts, p_input_tokens, p_output_tokens, p_cost_micro, p_currency, p_duration_ms, p_error_reason)
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------- 3. the platform budget check

-- Allowed only when ALL of these hold: the caller is the system or the platform agent, the kind is `company_assistant`, at least one platform budget
-- row exists (no budget means refused: fail closed), and for every period that has a budget (UTC day, UTC month) the USD cost already recorded is
-- below the limit. A call is checked BEFORE it is made, so one call can run over the limit by its own cost.
create function private.ai_platform_budget_check(p_kind text) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b record;
  v_spent bigint;
  v_found boolean := false;
begin
  if private.current_actor_type() not in ('system', 'ai') or p_kind is distinct from 'company_assistant' then
    return jsonb_build_object('allowed', false, 'currency', null);
  end if;
  for b in select period, limit_micros from public.ai_budgets where scope_type = 'platform' and shop_id is null and agent_kind = 'company_assistant' loop
    v_found := true;
    select coalesce(sum(r.cost_micro), 0) into v_spent
    from public.platform_ai_runs r
    where r.currency = 'USD'
      and r.created_at >= case b.period
        when 'day' then date_trunc('day', now() at time zone 'utc') at time zone 'utc'
        else date_trunc('month', now() at time zone 'utc') at time zone 'utc'
      end;
    if v_spent >= b.limit_micros then
      return jsonb_build_object('allowed', false, 'currency', 'USD');
    end if;
  end loop;
  return jsonb_build_object('allowed', v_found, 'currency', 'USD');
end
$$;

revoke all on function private.record_platform_ai_run(text, uuid, text, text, text, text, text, int, int, int, bigint, text, int, text), private.ai_platform_budget_check(text) from public;
grant execute on function private.record_platform_ai_run(text, uuid, text, text, text, text, text, int, int, int, bigint, text, int, text), private.ai_platform_budget_check(text) to app_worker;

-- ---------------------------------------------------------------- 4. platform calls appear in the usage view

create or replace view platform_ops.ai_usage_daily with (security_barrier = true) as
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
group by 1, r.agent_kind, r.status, r.provider, r.model, r.route_used, r.currency
union all
select
  (p.created_at at time zone 'utc')::date,
  'company_assistant'::text,
  p.status,
  p.provider,
  p.model,
  p.route_used,
  p.currency,
  count(*)::bigint,
  0::bigint,
  sum(p.attempts)::bigint,
  0::bigint,
  sum(p.input_tokens)::bigint,
  sum(p.output_tokens)::bigint,
  0::bigint,
  sum(p.cost_micro)::bigint,
  round(avg(p.duration_ms))::bigint,
  round(percentile_cont(0.95) within group (order by p.duration_ms))::bigint
from public.platform_ai_runs p
group by 1, p.status, p.provider, p.model, p.route_used, p.currency;
