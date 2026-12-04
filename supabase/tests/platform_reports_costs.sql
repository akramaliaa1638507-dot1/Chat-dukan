-- Phase 89 (old name 33D-1): checks for migration 20261204120000_platform_reports_costs.sql (platform cost entries and stored reports).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/platform_reports_costs.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 rights, CD060 actor, CD061 figures unchangeable, CD062 once only, CD063 wrong supersede, CD064 delete, CD065 agent, CD066 not found.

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

insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a89@example.test');
select set_config('test.agent', (select id::text from public.ai_agents where scope_type = 'platform' and kind = 'company_assistant'), true);

-- 1. Closed to every backend role --------------------------------------------------------------------------------------------------
do $$
declare r text;
begin
  foreach r in array array['app_api', 'app_worker', 'app_platform_ai', 'authenticated', 'anon'] loop
    execute format('set local role %I', r);
    begin
      perform 1 from public.platform_reports limit 1;
      raise exception '% could read platform_reports', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform 1 from public.platform_cost_entries limit 1;
      raise exception '% could read platform_cost_entries', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

-- 2. Cost entries: a person only, never changed, never deleted -------------------------------------------------------------------------
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, entered_by) values ('2026-12-01', 'hosting', 'Host Co', 5000, 'USD', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, 'CD060');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, entered_by) values ('2026-12-01', 'hosting', 'Host Co', 5000, 'USD', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, 'CD060');
select set_config('app.actor_type', 'user', true);
-- shape checks
select pg_temp.expect_error($q$insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, entered_by) values ('2026-12-15', 'hosting', 'Host Co', 5000, 'USD', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23514');
select pg_temp.expect_error($q$insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, entered_by) values ('2026-12-01', 'coffee', 'Host Co', 5000, 'USD', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23514');
select pg_temp.expect_error($q$insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, entered_by) values ('2026-12-01', 'hosting', 'Host Co', -1, 'USD', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23514');
select pg_temp.expect_error($q$insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, entered_by) values ('2026-12-01', 'hosting', 'Host Co', 5000, 'usd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23514');
-- the entry must name the person who is entering it
select pg_temp.expect_error($q$insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, entered_by) values ('2026-12-01', 'hosting', 'Host Co', 5000, 'USD', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$q$, 'CD060');
insert into public.platform_cost_entries (id, period_month, category, vendor, amount_minor, currency, note, entered_by)
values ('a0000000-0000-4000-8000-0000000000a1', '2026-12-01', 'hosting', 'Host Co', 5000, 'USD', 'first', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
-- a figure never changes
select pg_temp.expect_error($q$update public.platform_cost_entries set amount_minor = 6000 where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, 'CD061');
-- a correction adds a row and marks the old one superseded
insert into public.platform_cost_entries (id, period_month, category, vendor, amount_minor, currency, note, entered_by)
values ('a0000000-0000-4000-8000-0000000000a2', '2026-12-01', 'hosting', 'Host Co', 6000, 'USD', 'corrected', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select pg_temp.expect_error($q$update public.platform_cost_entries set superseded_by = 'a0000000-0000-4000-8000-0000000000a1' where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, '23514');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.platform_cost_entries set superseded_by = 'a0000000-0000-4000-8000-0000000000a2' where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, 'CD060');
select set_config('app.actor_type', 'user', true);
update public.platform_cost_entries set superseded_by = 'a0000000-0000-4000-8000-0000000000a2' where id = 'a0000000-0000-4000-8000-0000000000a1';
-- once only, never un-marked, no loop
select pg_temp.expect_error($q$update public.platform_cost_entries set superseded_by = null where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, 'CD062');
select pg_temp.expect_error($q$update public.platform_cost_entries set superseded_by = 'a0000000-0000-4000-8000-0000000000a1' where id = 'a0000000-0000-4000-8000-0000000000a2'$q$, 'CD063');
-- never deleted, never truncated
select pg_temp.expect_error($q$delete from public.platform_cost_entries where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, 'CD064');
select pg_temp.expect_error($q$truncate public.platform_cost_entries$q$, 'CD064');
do $$
begin
  if (select count(*) from public.platform_cost_entries where superseded_by is null) <> 1 then raise exception 'exactly one current entry'; end if;
end $$;

-- 3. Reports: stored by the system through the three functions -------------------------------------------------------------------------
set local role app_worker;
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$select * from private.store_platform_report('ai_cost', '2026-11-01', '2026-11-30', '{"total": 1}'::jsonb, null)$q$, 'CD060');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$select * from public.platform_reports$q$, '42501');
select set_config('test.r1', (select report_id::text from private.store_platform_report('ai_cost', '2026-11-01', '2026-11-30', '{"total": 1}'::jsonb, current_setting('test.agent')::uuid)), true);
do $$
declare v record;
begin
  -- the second call for the same kind and period finds the first and creates nothing
  select * into v from private.store_platform_report('ai_cost', '2026-11-01', '2026-11-30', '{"total": 2}'::jsonb, null);
  if v.created or v.report_id <> current_setting('test.r1')::uuid then raise exception 'a second store must find the first report'; end if;
end $$;
-- bad kind, bad period, tables that are not an object
select pg_temp.expect_error($q$select * from private.store_platform_report('gossip', '2026-11-01', '2026-11-30', '{}'::jsonb, null)$q$, '23514');
select pg_temp.expect_error($q$select * from private.store_platform_report('ai_usage', '2026-11-30', '2026-11-01', '{}'::jsonb, null)$q$, '23514');
select pg_temp.expect_error($q$select * from private.store_platform_report('ai_usage', '2026-11-01', '2026-11-30', '[1]'::jsonb, null)$q$, '23514');
-- finish: the narrative once
select private.finish_platform_report(current_setting('test.r1')::uuid, 'Cost was one.', true);
select pg_temp.expect_error(format($q$select private.finish_platform_report(%L, 'Again', true)$q$, current_setting('test.r1')), 'CD066');
select private.mark_platform_report_delivered(current_setting('test.r1')::uuid);
select pg_temp.expect_error(format($q$select private.mark_platform_report_delivered(%L)$q$, current_setting('test.r1')), 'CD066');
reset role;

-- 4. Reports: the figures never change, the narrative and delivery are set once, a report is kept 12 months ------------------------------
select pg_temp.expect_error(format($q$update public.platform_reports set tables = '{"total": 9}' where id = %L$q$, current_setting('test.r1')), 'CD061');
select pg_temp.expect_error(format($q$update public.platform_reports set narrative = 'Changed' where id = %L$q$, current_setting('test.r1')), 'CD062');
select pg_temp.expect_error(format($q$delete from public.platform_reports where id = %L$q$, current_setting('test.r1')), 'CD064');
select pg_temp.expect_error($q$truncate public.platform_reports$q$, 'CD064');
-- a new report holds only figures
select pg_temp.expect_error($q$insert into public.platform_reports (kind, period_start, period_end, tables, narrative) values ('ai_usage', '2026-11-01', '2026-11-30', '{}', 'Early words')$q$, 'CD062');
-- only the platform Company AI agent may be named as the author
select pg_temp.expect_error($q$insert into public.platform_reports (kind, period_start, period_end, tables, created_by_agent_id) values ('ai_usage', '2026-11-01', '2026-11-30', '{}', gen_random_uuid())$q$, 'CD065');
-- a narrative needs a narrative to be checked
select pg_temp.expect_error($q$insert into public.platform_reports (kind, period_start, period_end, tables, narrative_checked) values ('ai_usage', '2026-11-01', '2026-11-30', '{}', true)$q$, 'CD062');
-- a report older than 12 months may be removed (the retention job of a later phase); a newer one may not
insert into public.platform_reports (kind, period_start, period_end, tables, created_at) values ('ai_usage', '2025-01-01', '2025-01-31', '{}', now() - interval '13 months');
delete from public.platform_reports where period_start = '2025-01-01';
do $$
begin
  if exists (select 1 from public.platform_reports where period_start = '2025-01-01') then raise exception 'the old report should be gone'; end if;
  if not exists (select 1 from public.platform_reports where kind = 'ai_cost') then raise exception 'the new report must stay'; end if;
end $$;

-- 5. The worker may call only the three functions; the API and the AI role may call none ------------------------------------------------
set local role app_api;
select pg_temp.expect_error($q$select * from private.store_platform_report('ai_cost', '2026-10-01', '2026-10-31', '{}'::jsonb, null)$q$, '42501');
reset role;
set local role app_platform_ai;
select pg_temp.expect_error($q$select * from private.store_platform_report('ai_cost', '2026-10-01', '2026-10-31', '{}'::jsonb, null)$q$, '42501');
reset role;

rollback;
select 'platform reports and costs ok';
