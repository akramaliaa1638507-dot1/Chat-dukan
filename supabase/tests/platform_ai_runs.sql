-- Phase 92 (old name 33D part 4a): checks for migration 20261205120000_platform_ai_runs.sql (platform AI runs, platform budget check, usage view).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/platform_ai_runs.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 rights, CD060 actor, CD061 never changed, CD064 delete, CD065 wrong agent.

begin;

create function pg_temp.expect_error(p_sql text, p_state text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected SQLSTATE % but the statement succeeded: %', p_state, p_sql;
exception when others then
  if sqlstate <> p_state then
    raise exception 'expected SQLSTATE % but got % (%) for: %', p_state, sqlstate, sqlerrm, p_sql;
  end if;
end $$;

select set_config('test.agent', (select id::text from public.ai_agents where scope_type = 'platform' and kind = 'company_assistant'), true);

-- 1. Closed to every backend role ------------------------------------------------------------------------------------------------------
do $$
declare r text;
begin
  foreach r in array array['app_api', 'app_worker', 'app_platform_ai', 'authenticated', 'anon'] loop
    execute format('set local role %I', r);
    begin
      perform 1 from public.platform_ai_runs limit 1;
      raise exception '% could read platform_ai_runs', r;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.platform_ai_runs (correlation_id, agent_id, route, status) values ('x', current_setting('test.agent')::uuid, 'r', 'ok');
      raise exception '% could write platform_ai_runs', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

-- 2. The one write path: system or AI actor, the platform agent only -------------------------------------------------------------------
set local role app_worker;
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error(format($q$select private.record_platform_ai_run('c1', %L, 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, 100, 20, 500, 'USD', 300, null)$q$, current_setting('test.agent')), 'CD060');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$select private.record_platform_ai_run('c1', 'ffffffff-ffff-4fff-8fff-ffffffffffff', 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, 100, 20, 500, 'USD', 300, null)$q$, 'CD065');
select pg_temp.expect_error(format($q$select private.record_platform_ai_run('c1', %L, 'report_narrative', 'gossip', 'openai', 'm1', 'primary', 1, 100, 20, 500, 'USD', 300, null)$q$, current_setting('test.agent')), '23514');
select pg_temp.expect_error(format($q$select private.record_platform_ai_run('c1', %L, 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, -1, 20, 500, 'USD', 300, null)$q$, current_setting('test.agent')), '23514');
select private.record_platform_ai_run('c1', current_setting('test.agent')::uuid, 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, 100, 20, 500, 'USD', 300, null);
select set_config('app.actor_type', 'ai', true);
select private.record_platform_ai_run('c2', current_setting('test.agent')::uuid, 'report_narrative', 'provider_failed', 'openai', 'm1', 'primary', 2, 0, 0, 0, 'USD', 900, 'timeout');
reset role;

-- 3. Append only -----------------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$update public.platform_ai_runs set cost_micro = 1 where correlation_id = 'c1'$q$, 'CD061');
select pg_temp.expect_error($q$delete from public.platform_ai_runs where correlation_id = 'c1'$q$, 'CD064');
select pg_temp.expect_error($q$truncate public.platform_ai_runs$q$, 'CD064');

-- 4. The platform budget: no budget row means refused; the limit counts USD cost of today and this month ---------------------------------
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$
declare v jsonb;
begin
  v := private.ai_platform_budget_check('company_assistant');
  if (v->>'allowed')::boolean then raise exception 'no budget row must refuse'; end if;
  v := private.ai_platform_budget_check('customer_chat');
  if (v->>'allowed')::boolean then raise exception 'a shop agent kind must be refused'; end if;
end $$;
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (private.ai_platform_budget_check('company_assistant')->>'allowed')::boolean then raise exception 'a person actor must be refused'; end if;
end $$;
reset role;
-- a budget row of the platform: limit 1000 micros per day, a single call may cost 400
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
insert into auth.users (id, aud, role, email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a92@example.test') on conflict do nothing;
insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values ('platform', null, 'company_assistant', 'day', 1000, 400, 4);
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$
declare v jsonb;
begin
  v := private.ai_platform_budget_check('company_assistant');
  if not (v->>'allowed')::boolean or v->>'currency' <> 'USD' then raise exception 'spent 500 of 1000 must be allowed, got %', v; end if;
  perform private.record_platform_ai_run('c3', current_setting('test.agent')::uuid, 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, 100, 20, 600, 'USD', 300, null);
  v := private.ai_platform_budget_check('company_assistant');
  if (v->>'allowed')::boolean then raise exception 'spent 1100 of 1000 must be refused, got %', v; end if;
end $$;
reset role;

-- 5. The usage view shows platform calls, with no shop ---------------------------------------------------------------------------------
do $$
declare v record;
begin
  select runs, shops, cost_micro into v from platform_ops.ai_usage_daily where agent_kind = 'company_assistant' and status = 'ok' and day = (now() at time zone 'utc')::date;
  if v.runs <> 2 or v.shops <> 0 or v.cost_micro <> 1100 then raise exception 'platform usage row is wrong: %', v; end if;
  select runs into v from platform_ops.ai_usage_daily where agent_kind = 'company_assistant' and status = 'provider_failed' and day = (now() at time zone 'utc')::date;
  if v.runs <> 1 then raise exception 'platform failed row is wrong: %', v; end if;
end $$;

-- 6. The platform AI role still reads the view and still no table ---------------------------------------------------------------------
set local role app_platform_ai;
select count(*) from platform_ops.ai_usage_daily;
select pg_temp.expect_error($q$select 1 from public.platform_ai_runs$q$, '42501');
reset role;

rollback;
