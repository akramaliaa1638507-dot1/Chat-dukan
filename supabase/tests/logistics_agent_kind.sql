-- Phase 179: checks for migration 20261231120000_logistics_agent_kind.sql. One transaction, rolled back. NOT run yet.
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/logistics_agent_kind.sql
begin;

-- Every agent kind check knows the new kind.
do $$
declare n int;
begin
  select count(*) into n from pg_constraint
   where contype = 'c'
     and conname in ('ai_agents_kind_check', 'ai_budgets_agent_kind_check', 'ai_kill_switches_agent_kind_check', 'ai_runs_agent_kind_check',
                     'prompt_versions_agent_kind_check', 'ai_agent_runs_agent_kind_check', 'ai_routes_allowed_kinds_check')
     and pg_get_constraintdef(oid) like '%logistics_exception%';
  if n <> 7 then raise exception 'expected 7 widened constraints, found %', n; end if;
end $$;

-- A shop with no switch: the new kind is not blocked. An unknown kind still is.
select set_config('app.shop_id', '68000000-0000-4000-8000-000000000001', true);
do $$ begin
  if private.ai_is_blocked('68000000-0000-4000-8000-000000000001', 'logistics_exception', null) then
    raise exception 'logistics_exception is treated as unknown';
  end if;
  if not private.ai_is_blocked('68000000-0000-4000-8000-000000000001', 'no_such_kind', null) then
    raise exception 'an unknown kind must be blocked';
  end if;
  if private.ai_get_active_prompts('68000000-0000-4000-8000-000000000001', 'agent_step', 'logistics_exception') is null then
    raise exception 'the prompt reader does not know logistics_exception';
  end if;
end $$;

rollback;
