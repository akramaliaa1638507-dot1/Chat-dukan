-- Phase 146 (old name 54 part 1): checks for migration 20261222120000_feature_flags.sql (feature flags).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/feature_flags.sql
-- One transaction, rolled back. Written without a database: NOT run yet.
-- SQLSTATE: 42501 no right on the table, 23514 a flag key, scope or scope value that does not fit, 23505 a second row for the same flag, scope and value.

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

-- Rows are seeded as the superuser.
insert into public.feature_flags (flag_key, scope, scope_value, enabled) values
  ('country.enabled', 'country', 'PK', true),
  ('channel.whatsapp.enabled', 'global', null, false),
  ('ai.merchant_assistant.enabled', 'shop', '11111111-1111-4111-8111-111111111111', false);

-- Shape checks.
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('Bad Key', 'global', null, true)$$, '23514');
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('country.enabled', 'planet', null, true)$$, '23514');
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('country.enabled', 'global', 'PK', true)$$, '23514');
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('country.enabled', 'country', 'pk', true)$$, '23514');
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('country.enabled', 'shop', 'not-a-uuid', true)$$, '23514');
-- One row per flag, scope and value (also for the global row with no value).
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('country.enabled', 'country', 'PK', false)$$, '23505');
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('channel.whatsapp.enabled', 'global', null, true)$$, '23505');

-- The backend and the worker read every row through the one function; nobody touches the table.
set local role app_api;
do $$ begin
  if (select count(*) from private.feature_flags_read()) <> 3 then raise exception 'app_api should read 3 rows through the function'; end if;
end $$;
select pg_temp.expect_error($$select * from public.feature_flags$$, '42501');
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('a.b', 'global', null, true)$$, '42501');
select pg_temp.expect_error($$update public.feature_flags set enabled = true$$, '42501');
select pg_temp.expect_error($$delete from public.feature_flags$$, '42501');
reset role;

set local role app_worker;
do $$ begin
  if (select count(*) from private.feature_flags_read()) <> 3 then raise exception 'app_worker should read 3 rows through the function'; end if;
end $$;
select pg_temp.expect_error($$select * from public.feature_flags$$, '42501');
reset role;

-- A signed-in client and the platform AI role cannot read, even through the function.
set local role authenticated;
select pg_temp.expect_error($$select * from private.feature_flags_read()$$, '42501');
reset role;
set local role app_platform_ai;
select pg_temp.expect_error($$select * from private.feature_flags_read()$$, '42501');
reset role;

rollback;
