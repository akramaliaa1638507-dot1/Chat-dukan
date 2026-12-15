-- Phase 93 (old name 33D part 4b), migration 42: what the gateway needs to let the platform Company AI make a call.
-- Forward-only. Written without a database: NOT run. Migration 41 is left as it was. What it does:
--   1. `platform_ai_runs.status` also accepts `no_prompt`. The gateway refuses a prompt call with no active shared prompt as `no_prompt` and writes
--      a run row for it, as it does for a shop call; migration 41 did not list that status, so the row would have been refused silently.
--      The old check is found by what it says (not by its name, which was never fixed) and replaced by a named one.
--   2. `private.ai_platform_limits(agent)`: the platform twin of the read the estimate check does on a shop's budget rows. Smallest
--      `max_run_micros` of the platform budget rows and the smallest USD amount left in any period. It also answers null when the agent is not
--      the platform `company_assistant`, so a call with a made-up agent id is refused BEFORE it costs money (a run row for it could not be
--      written, and a call that is not in `platform_ai_runs` is a call the budget cannot see).
-- Nothing else changes: no table, no grant on a table, no policy, no view.

-- ---------------------------------------------------------------- 1. the status list

do $$
declare c text;
begin
  select con.conname into c
  from pg_constraint con
  where con.conrelid = 'public.platform_ai_runs'::regclass
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) like '%over_budget%'
    and pg_get_constraintdef(con.oid) like '%status%';
  if c is null then
    raise exception 'the status check of platform_ai_runs was not found';
  end if;
  execute format('alter table public.platform_ai_runs drop constraint %I', c);
end $$;

alter table public.platform_ai_runs
  add constraint platform_ai_runs_status_list
  check (status in ('ok', 'blocked', 'over_budget', 'scope_denied', 'no_route', 'no_prompt', 'provider_failed', 'bad_output'));

-- ---------------------------------------------------------------- 2. the limits read

-- Answers null (refused) when the caller is not the system or the platform agent, or when the agent is not the platform `company_assistant`.
-- Otherwise {max_run, remaining}: both null when there is no platform budget row (the budget check refuses that case on its own). Only USD cost
-- counts, the same rule and the same UTC periods as `private.ai_platform_budget_check`. `remaining` is never below 0.
create function private.ai_platform_limits(p_agent uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b record;
  v_spent bigint;
  v_max bigint := null;
  v_left bigint := null;
begin
  if private.current_actor_type() not in ('system', 'ai') then
    return null;
  end if;
  if p_agent is null or not exists (select 1 from public.ai_agents a where a.id = p_agent and a.scope_type = 'platform' and a.kind = 'company_assistant') then
    return null;
  end if;
  for b in select period, limit_micros, max_run_micros from public.ai_budgets where scope_type = 'platform' and shop_id is null and agent_kind = 'company_assistant' loop
    select coalesce(sum(r.cost_micro), 0) into v_spent
    from public.platform_ai_runs r
    where r.currency = 'USD'
      and r.created_at >= case b.period
        when 'day' then date_trunc('day', now() at time zone 'utc') at time zone 'utc'
        else date_trunc('month', now() at time zone 'utc') at time zone 'utc'
      end;
    if v_max is null or b.max_run_micros < v_max then v_max := b.max_run_micros; end if;
    if v_left is null or greatest(b.limit_micros - v_spent, 0) < v_left then v_left := greatest(b.limit_micros - v_spent, 0); end if;
  end loop;
  return jsonb_build_object('max_run', v_max, 'remaining', v_left);
end
$$;

revoke all on function private.ai_platform_limits(uuid) from public;
grant execute on function private.ai_platform_limits(uuid) to app_worker;
