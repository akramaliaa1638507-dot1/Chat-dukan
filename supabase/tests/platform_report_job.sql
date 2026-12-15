-- Phase 95 (old name 33D part 6): checks for migration 20261205140000_platform_report_job.sql (the platform AI role for the worker, the platform agent
-- lookup, the delivery list, the 12 month purge).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/platform_report_job.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 no privilege, CD060 not the system actor, CD067 bad arguments.
-- Note: this file runs as the database owner, so `set role` is allowed whatever the membership; the membership itself is checked with pg_has_role.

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

-- 1. The role switch: the worker is a member of the platform AI role (set only where the server says so), and inside the role only the views are readable ----
do $$
begin
  if not pg_has_role('app_worker', 'app_platform_ai', 'MEMBER') then raise exception 'app_worker must be a member of app_platform_ai'; end if;
  if current_setting('server_version_num')::int >= 160000 then
    if not pg_has_role('app_worker', 'app_platform_ai', 'SET') then raise exception 'app_worker must be able to SET ROLE app_platform_ai'; end if;
    if pg_has_role('app_worker', 'app_platform_ai', 'USAGE') then raise exception 'app_worker must not inherit the rights of app_platform_ai'; end if;
  end if;
  if exists (select 1 from pg_roles where rolname = 'app_platform_ai' and (rolcanlogin or rolinherit or rolsuper or rolbypassrls)) then
    raise exception 'app_platform_ai must stay nologin, noinherit, nosuper, nobypassrls';
  end if;
end $$;
set local role app_platform_ai;
select count(*) from platform_ops.job_queue_state;
select count(*) from platform_ops.ai_usage_daily;
select pg_temp.expect_error('select count(*) from public.platform_reports', '42501');
select pg_temp.expect_error('select count(*) from public.platform_ai_runs', '42501');
select pg_temp.expect_error('select private.platform_report_agent()', '42501');
reset role;

-- 2. The agent lookup: system actor only, worker only, and only while the platform agent is active -------------------------------------------
set local role app_api;
select pg_temp.expect_error('select private.platform_report_agent()', '42501');
reset role;
set local role app_worker;
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error('select private.platform_report_agent()', 'CD060');
select set_config('app.actor_type', 'system', true);
do $$
begin
  if private.platform_report_agent() is not null then raise exception 'the platform agent is disabled after migration 6: expected null'; end if;
end $$;
reset role;
select set_config('app.actor_type', 'user', true);
update public.ai_agents set status = 'active' where scope_type = 'platform' and kind = 'company_assistant';
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$
begin
  if private.platform_report_agent() is distinct from current_setting('test.agent')::uuid then raise exception 'an active platform agent must be returned'; end if;
end $$;
reset role;
select set_config('app.actor_type', 'user', true);
update public.ai_agents set status = 'paused' where scope_type = 'platform' and kind = 'company_assistant';
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$
begin
  if private.platform_report_agent() is not null then raise exception 'a paused platform agent must give null'; end if;
end $$;
reset role;

-- 3. The delivery list: undelivered only, inside the window, oldest first, bounded arguments -------------------------------------------------
set local role app_worker;
select set_config('app.actor_type', 'system', true);
select private.store_platform_report('ai_cost', '2026-12-01', '2026-12-01', '{"version":1,"kind":"ai_cost"}'::jsonb, current_setting('test.agent')::uuid);
select private.store_platform_report('ai_usage', '2026-12-01', '2026-12-01', '{"version":1,"kind":"ai_usage"}'::jsonb, current_setting('test.agent')::uuid);
reset role;
-- an old one (10 days) and a very old one (13 months), written by the owner so their creation time can be chosen
insert into public.platform_reports (kind, period_start, period_end, tables, created_at) values
  ('ai_provider', '2026-11-20', '2026-11-20', '{"version":1,"kind":"ai_provider"}'::jsonb, now() - interval '10 days'),
  ('platform_health', '2025-10-01', '2025-10-01', '{"version":1,"kind":"platform_health"}'::jsonb, now() - interval '13 months'),
  ('ai_cost', '2026-02-01', '2026-02-01', '{"version":1,"kind":"ai_cost"}'::jsonb, now() - interval '11 months');
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$
declare n int;
begin
  select count(*) into n from private.platform_reports_to_deliver(7, 20);
  if n <> 2 then raise exception 'a 7 day window must list the 2 new reports, got %', n; end if;
  select count(*) into n from private.platform_reports_to_deliver(31, 20);
  if n <> 3 then raise exception 'a 31 day window must also list the 10 day old one, got %', n; end if;
  select count(*) into n from private.platform_reports_to_deliver(31, 1);
  if n <> 1 then raise exception 'the limit must cut the list, got %', n; end if;
  if (select kind from private.platform_reports_to_deliver(31, 1)) <> 'ai_provider' then raise exception 'the oldest report must come first'; end if;
  if exists (select 1 from private.platform_reports_to_deliver(7, 20) where tables is null) then raise exception 'the figures must be returned'; end if;
end $$;
select pg_temp.expect_error('select * from private.platform_reports_to_deliver(0, 20)', 'CD067');
select pg_temp.expect_error('select * from private.platform_reports_to_deliver(32, 20)', 'CD067');
select pg_temp.expect_error('select * from private.platform_reports_to_deliver(7, 0)', 'CD067');
select pg_temp.expect_error('select * from private.platform_reports_to_deliver(7, 51)', 'CD067');
select pg_temp.expect_error('select * from private.platform_reports_to_deliver(null, 20)', 'CD067');
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error('select * from private.platform_reports_to_deliver(7, 20)', 'CD060');
select set_config('app.actor_type', 'system', true);
-- a delivered report leaves the list
select private.mark_platform_report_delivered((select report_id from private.platform_reports_to_deliver(7, 20) limit 1));
do $$
declare n int;
begin
  select count(*) into n from private.platform_reports_to_deliver(7, 20);
  if n <> 1 then raise exception 'a delivered report must leave the list, got %', n; end if;
end $$;
reset role;
set local role app_api;
select pg_temp.expect_error('select * from private.platform_reports_to_deliver(7, 20)', '42501');
reset role;

-- 4. The 12 month purge: only older rows, both tables, system actor and worker only ----------------------------------------------------------
insert into public.platform_ai_runs (correlation_id, agent_id, route, status, created_at) values
  ('old-run', current_setting('test.agent')::uuid, 'report_narrative', 'ok', now() - interval '13 months'),
  ('young-run', current_setting('test.agent')::uuid, 'report_narrative', 'ok', now() - interval '11 months');
set local role app_worker;
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error('select private.purge_platform_reports()', 'CD060');
select pg_temp.expect_error('select private.purge_platform_ai_runs()', 'CD060');
select set_config('app.actor_type', 'system', true);
do $$
begin
  if private.purge_platform_reports() <> 1 then raise exception 'exactly the 13 month old report must be purged'; end if;
  if private.purge_platform_ai_runs() <> 1 then raise exception 'exactly the 13 month old run must be purged'; end if;
  if private.purge_platform_reports() <> 0 or private.purge_platform_ai_runs() <> 0 then raise exception 'a second purge must find nothing'; end if;
end $$;
reset role;
do $$
begin
  if (select count(*) from public.platform_reports) <> 4 then raise exception 'the 4 younger reports must stay'; end if;
  if (select count(*) from public.platform_ai_runs where correlation_id = 'young-run') <> 1 then raise exception 'the 11 month old run must stay'; end if;
  if exists (select 1 from public.platform_reports where kind = 'platform_health') then raise exception 'the old report must be gone'; end if;
end $$;
set local role app_api;
select pg_temp.expect_error('select private.purge_platform_reports()', '42501');
select pg_temp.expect_error('select private.purge_platform_ai_runs()', '42501');
reset role;
-- the guard still refuses a delete of a young row, even for the owner
select pg_temp.expect_error($q$delete from public.platform_reports where kind = 'ai_cost' and period_start = '2026-02-01' and created_at > now() - interval '12 months'$q$, 'CD064');

rollback;
