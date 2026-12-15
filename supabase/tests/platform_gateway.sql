-- Phase 93 (old name 33D part 4b): checks for migration 20261205130000_platform_gateway.sql (the `no_prompt` status of platform AI runs, the platform limits read).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/platform_gateway.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 23514 check violation, CD065 wrong agent.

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

-- 1. The status list: no_prompt is accepted, an unknown status is not, and exactly one status check is left ----------------------------------
do $$
declare n int;
begin
  select count(*) into n from pg_constraint
  where conrelid = 'public.platform_ai_runs'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%over_budget%';
  if n <> 1 then raise exception 'expected one status check on platform_ai_runs, found %', n; end if;
end $$;
set local role app_worker;
select set_config('app.actor_type', 'system', true);
select private.record_platform_ai_run('p1', current_setting('test.agent')::uuid, 'report_narrative', 'no_prompt', null, null, null, 0, 0, 0, 0, null, 5, 'no_shared_prompt');
select pg_temp.expect_error(format($q$select private.record_platform_ai_run('p2', %L, 'report_narrative', 'gossip', null, null, null, 0, 0, 0, 0, null, 5, null)$q$, current_setting('test.agent')), '23514');
reset role;

-- 2. The limits read: refused for a person actor and for any agent that is not the platform Company AI -----------------------------------
set local role app_worker;
select set_config('app.actor_type', 'user', true);
do $$
begin
  if private.ai_platform_limits(current_setting('test.agent')::uuid) is not null then raise exception 'a person actor must get null'; end if;
end $$;
select set_config('app.actor_type', 'system', true);
do $$
begin
  if private.ai_platform_limits('ffffffff-ffff-4fff-8fff-ffffffffffff') is not null then raise exception 'an unknown agent must get null'; end if;
  if private.ai_platform_limits(null) is not null then raise exception 'a null agent must get null'; end if;
  -- no platform budget row yet: an answer with both numbers null (the budget check refuses this case on its own)
  if private.ai_platform_limits(current_setting('test.agent')::uuid) <> jsonb_build_object('max_run', null, 'remaining', null) then
    raise exception 'no budget row must give two nulls, got %', private.ai_platform_limits(current_setting('test.agent')::uuid);
  end if;
end $$;
reset role;

-- 3. The numbers: a day budget of 1000 with a call limit of 400, and a month budget of 5000 with a call limit of 300 --------------------------
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', true);
insert into auth.users (id, aud, role, email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab', 'authenticated', 'authenticated', 'a93@example.test') on conflict do nothing;
insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values
  ('platform', null, 'company_assistant', 'day', 1000, 400, 4),
  ('platform', null, 'company_assistant', 'month', 5000, 300, 4);
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$
declare v jsonb;
begin
  v := private.ai_platform_limits(current_setting('test.agent')::uuid);
  if (v->>'max_run')::bigint <> 300 or (v->>'remaining')::bigint <> 1000 then raise exception 'nothing spent: expected 300 and 1000, got %', v; end if;
  perform private.record_platform_ai_run('p3', current_setting('test.agent')::uuid, 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, 100, 20, 600, 'USD', 300, null);
  v := private.ai_platform_limits(current_setting('test.agent')::uuid);
  if (v->>'remaining')::bigint <> 400 then raise exception 'spent 600: the day has 400 left, got %', v; end if;
  -- a cost in another currency is not counted
  perform private.record_platform_ai_run('p4', current_setting('test.agent')::uuid, 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, 100, 20, 900, 'PKR', 300, null);
  v := private.ai_platform_limits(current_setting('test.agent')::uuid);
  if (v->>'remaining')::bigint <> 400 then raise exception 'a PKR cost must not count, got %', v; end if;
  -- spent beyond the limit: never below 0
  perform private.record_platform_ai_run('p5', current_setting('test.agent')::uuid, 'report_narrative', 'ok', 'openai', 'm1', 'primary', 1, 100, 20, 900, 'USD', 300, null);
  v := private.ai_platform_limits(current_setting('test.agent')::uuid);
  if (v->>'remaining')::bigint <> 0 then raise exception 'overspent: expected 0 left, got %', v; end if;
end $$;
reset role;

-- 4. Only the worker may call it ---------------------------------------------------------------------------------------------------------------
do $$
declare r text;
begin
  foreach r in array array['app_api', 'app_platform_ai', 'authenticated', 'anon'] loop
    execute format('set local role %I', r);
    begin
      perform private.ai_platform_limits(current_setting('test.agent')::uuid);
      raise exception '% could call ai_platform_limits', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

rollback;
