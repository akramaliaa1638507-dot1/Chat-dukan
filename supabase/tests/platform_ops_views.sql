-- Phase 90 (old name 33D part 2): checks for migration 20261204130000_platform_ops_views.sql (the platform_ops views and the rights of app_platform_ai).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/platform_ops_views.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.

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

-- 1. THE ENUMERATION TEST (docs/01 17.3 item 3, docs/05 section 21): every table, view and sequence of the database, one by one -------------
-- The platform AI role has NO right on anything, except SELECT on the eight views of platform_ops.
do $$
declare
  r record;
  v_views text[] := array['ai_usage_daily', 'ai_cost_by_shop_daily', 'agent_runs_daily', 'ai_budgets_state', 'ai_kill_switches_state', 'job_queue_state', 'webhook_event_state', 'cost_entries_current'];
  v_checked int := 0;
  v_views_seen int := 0;
begin
  for r in
    select c.oid, n.nspname, c.relname, c.relkind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')
      and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast', 'extensions') -- extensions: Supabase's own statistics views
      and n.nspname !~ '^pg_temp'
  loop
    v_checked := v_checked + 1;
    if r.relkind = 'S' then
      if has_sequence_privilege('app_platform_ai', r.oid, 'USAGE,SELECT,UPDATE') then raise exception 'app_platform_ai has a right on the sequence %.%', r.nspname, r.relname; end if;
    elsif r.nspname = 'platform_ops' and r.relkind = 'v' and r.relname = any (v_views) then
      v_views_seen := v_views_seen + 1;
      if not has_table_privilege('app_platform_ai', r.oid, 'SELECT') then raise exception 'app_platform_ai can not read the view %', r.relname; end if;
      if has_table_privilege('app_platform_ai', r.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'app_platform_ai can write or reference the view %', r.relname; end if;
    else
      if has_table_privilege('app_platform_ai', r.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege('app_platform_ai', r.oid, 'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception 'app_platform_ai has a right on %.% (it must have none)', r.nspname, r.relname;
      end if;
    end if;
  end loop;
  if v_checked < 50 then raise exception 'the enumeration looked at only % relations; something is wrong with the test', v_checked; end if;
  if v_views_seen <> 8 then raise exception 'expected the 8 platform_ops views, found %', v_views_seen; end if;
  if has_schema_privilege('app_platform_ai', 'private', 'USAGE') or has_schema_privilege('app_platform_ai', 'auth', 'USAGE')
     or has_schema_privilege('app_platform_ai', 'storage', 'USAGE') or has_schema_privilege('app_platform_ai', 'realtime', 'USAGE') then
    raise exception 'app_platform_ai has usage on a schema it must not touch';
  end if;
  if not has_schema_privilege('app_platform_ai', 'platform_ops', 'USAGE') then raise exception 'app_platform_ai needs usage on platform_ops'; end if;
end $$;

-- 2. No other role can read the views --------------------------------------------------------------------------------------------------
do $$
declare r text;
begin
  foreach r in array array['app_api', 'app_worker', 'authenticated', 'anon'] loop
    execute format('set local role %I', r);
    begin
      perform 1 from platform_ops.ai_usage_daily limit 1;
      raise exception '% could read platform_ops.ai_usage_daily', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end $$;

-- 3. No column of any view can hold content, a person, free text or a secret ------------------------------------------------------------
do $$
declare bad text;
begin
  select string_agg(table_name || '.' || column_name, ', ') into bad
  from information_schema.columns
  where table_schema = 'platform_ops'
    and (column_name ~* '(payload|message|content|body|text|note|error|customer|phone|email|name|address|token_value|secret|key_value|set_by|entered_by|external|dedupe|signature|prompt|summary)'
         or column_name = 'reason');  -- end_reason is a code (lower case words), not free text
  if bad is not null then raise exception 'a platform_ops column looks like content or a person: %', bad; end if;
end $$;

-- 4. The figures come back through the view, as the platform AI role -----------------------------------------------------------------------
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone)
values ('a0000000-0000-4000-8000-0000000000f1', 'Ops shop', 'ops-test90', 'PK', 'ur', 'PKR', 'Asia/Karachi');
insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, provider, model, route_used, attempts, input_tokens, output_tokens, cost_micro, currency, duration_ms)
values
  ('c1', 'a0000000-0000-4000-8000-0000000000f1', 'customer_chat', gen_random_uuid(), 'customer_reply', 'ok', 'openai', 'm1', 'primary', 1, 100, 50, 2000, 'USD', 400),
  ('c2', 'a0000000-0000-4000-8000-0000000000f1', 'customer_chat', gen_random_uuid(), 'customer_reply', 'ok', 'openai', 'm1', 'primary', 1, 300, 150, 6000, 'USD', 800),
  ('c3', 'a0000000-0000-4000-8000-0000000000f1', 'customer_chat', gen_random_uuid(), 'customer_reply', 'provider_failed', 'openai', 'm1', 'primary', 2, 0, 0, 0, 'USD', 100);
insert into auth.users (id, aud, role, email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a90@example.test');
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'user', true);
insert into public.platform_cost_entries (id, period_month, category, vendor, amount_minor, currency, note, entered_by)
values ('a0000000-0000-4000-8000-0000000000a1', '2026-12-01', 'hosting', 'Host Co', 5000, 'USD', 'secret note', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
       ('a0000000-0000-4000-8000-0000000000a2', '2026-12-01', 'hosting', 'Host Co', 6000, 'USD', 'secret note 2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
update public.platform_cost_entries set superseded_by = 'a0000000-0000-4000-8000-0000000000a2' where id = 'a0000000-0000-4000-8000-0000000000a1';

set local role app_platform_ai;
do $$
declare v record;
begin
  select sum(runs) as runs, sum(cost_micro) as cost, sum(input_tokens) as tin into v from platform_ops.ai_usage_daily where status = 'ok';
  if v.runs <> 2 or v.cost <> 8000 or v.tin <> 400 then raise exception 'ai_usage_daily figures wrong: %', v; end if;
  select sum(failed_runs) as failed, sum(cost_micro) as cost into v from platform_ops.ai_cost_by_shop_daily where shop_id = 'a0000000-0000-4000-8000-0000000000f1';
  if v.failed <> 1 or v.cost <> 8000 then raise exception 'ai_cost_by_shop_daily figures wrong: %', v; end if;
  select count(*) as n, max(amount_minor) as amount into v from platform_ops.cost_entries_current where period_month = '2026-12-01';
  if v.n <> 1 or v.amount <> 6000 then raise exception 'cost_entries_current must show only the corrected entry: %', v; end if;
end $$;
-- and still nothing under the views
select pg_temp.expect_error($q$select * from public.ai_runs$q$, '42501');
select pg_temp.expect_error($q$select * from public.platform_cost_entries$q$, '42501');
select pg_temp.expect_error($q$select * from private.outbox_events$q$, '42501');
select pg_temp.expect_error($q$update platform_ops.ai_usage_daily set runs = 0$q$, '55000'); -- an aggregate view can never be updated
reset role;

rollback;
select 'platform_ops views ok';
