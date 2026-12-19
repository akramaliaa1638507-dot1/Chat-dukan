-- Phase 148 (old name 54 part 3): checks for migration 20261223120000_feature_flags_admin.sql (admin write path and change log of the feature flags).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/feature_flags_admin.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE: CD070 not allowed, CD071 no such flag row, CD067 bad reason or page size, 23514 shape, 42501 no privilege.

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
create function pg_temp.as_user(p_user text) returns void language plpgsql as $$
begin
  perform set_config('app.user_id', p_user, true);
  perform set_config('app.actor_type', 'user', true);
end $$;

insert into auth.users (id, aud, role, email) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'authenticated', 'authenticated', 'eng148@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', 'authenticated', 'authenticated', 'sup148@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', 'authenticated', 'authenticated', 'fin148@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'authenticated', 'authenticated', 'nomfa148@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000005', 'authenticated', 'authenticated', 'plain148@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000006', 'authenticated', 'authenticated', 'sa148@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'engineer', true, 'active'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', 'support', true, 'active'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', 'finance', true, 'active'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'engineer', false, 'active'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000006', 'super_admin', true, 'active');

set local role app_api;

-- 1. Who may read and who may change ---------------------------------------------------------------------------------------------------------
select pg_temp.as_user('bbbbbbbb-bbbb-4bbb-8bbb-000000000001');
select private.admin_set_feature_flag('country.enabled', 'country', 'PK', true, 'launch in Pakistan');
select pg_temp.as_user('bbbbbbbb-bbbb-4bbb-8bbb-000000000002');
do $$ begin
  if (select count(*) from private.admin_list_feature_flags()) <> 1 then raise exception 'support should read 1 flag'; end if;
  if (select count(*) from private.admin_list_feature_flag_changes(10, null)) <> 1 then raise exception 'support should read 1 change'; end if;
end $$;
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'country', 'AE', true, 'x')$$, 'CD070');
select pg_temp.expect_error($$select private.admin_clear_feature_flag('country.enabled', 'country', 'PK', 'x')$$, 'CD070');
select pg_temp.as_user('bbbbbbbb-bbbb-4bbb-8bbb-000000000003');
select pg_temp.expect_error($$select * from private.admin_list_feature_flags()$$, 'CD070');
select pg_temp.expect_error($$select * from private.admin_list_feature_flag_changes(10, null)$$, 'CD070');
select pg_temp.as_user('bbbbbbbb-bbbb-4bbb-8bbb-000000000004');
select pg_temp.expect_error($$select * from private.admin_list_feature_flags()$$, 'CD070');
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'country', 'AE', true, 'x')$$, 'CD070');
select pg_temp.as_user('bbbbbbbb-bbbb-4bbb-8bbb-000000000005');
select pg_temp.expect_error($$select * from private.admin_list_feature_flags()$$, 'CD070');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($$select * from private.admin_list_feature_flags()$$, 'CD070');

-- 2. Setting, repeating, changing, clearing: one log row per real change ----------------------------------------------------------------------
select pg_temp.as_user('bbbbbbbb-bbbb-4bbb-8bbb-000000000006');
do $$
declare r boolean;
begin
  select private.admin_set_feature_flag('country.enabled', 'country', 'PK', true, 'repeat') into r;
  if r then raise exception 'the same value must change nothing'; end if;
  select private.admin_set_feature_flag('country.enabled', 'country', 'PK', false, '  pause for a fix  ') into r;
  if not r then raise exception 'a new value must change'; end if;
  select private.admin_set_feature_flag('channel.whatsapp.enabled', 'global', null, false, 'provider outage') into r;
  if not r then raise exception 'a global row must be created'; end if;
  select private.admin_set_feature_flag('channel.whatsapp.enabled', 'global', null, false, 'again') into r;
  if r then raise exception 'a global repeat must change nothing (no second row)'; end if;
  if (select count(*) from private.admin_list_feature_flags()) <> 2 then raise exception '2 flag rows expected'; end if;
  -- newest first: whatsapp off, PK off, PK on
  if (select count(*) from private.admin_list_feature_flag_changes(100, null)) <> 3 then raise exception '3 change rows expected'; end if;
  if (select reason from private.admin_list_feature_flag_changes(1, null)) <> 'provider outage' then raise exception 'newest change first, reason as written'; end if;
  if not exists (select 1 from private.admin_list_feature_flag_changes(100, null) c where c.flag_key = 'country.enabled' and c.old_enabled = true and c.new_enabled = false and c.reason = 'pause for a fix' and c.changed_by = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000006') then
    raise exception 'the change from on to off, trimmed reason and the person must be logged';
  end if;
  select private.admin_clear_feature_flag('country.enabled', 'country', 'PK', 'back to the setting') into r;
  if not r then raise exception 'clear must say true'; end if;
  if (select count(*) from private.admin_list_feature_flags()) <> 1 then raise exception 'one row must remain after the clear'; end if;
  if not exists (select 1 from private.admin_list_feature_flag_changes(100, null) c where c.old_enabled = false and c.new_enabled is null) then raise exception 'the clear must be logged with a null new value'; end if;
end $$;
select pg_temp.expect_error($$select private.admin_clear_feature_flag('country.enabled', 'country', 'PK', 'again')$$, 'CD071');

-- 3. Bad input ---------------------------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'country', 'AE', true, '')$$, 'CD067');
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'country', 'AE', true, '   ')$$, 'CD067');
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'country', 'AE', true, repeat('x', 301))$$, 'CD067');
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'country', 'AE', null, 'x')$$, 'CD067');
select pg_temp.expect_error($$select private.admin_clear_feature_flag('country.enabled', 'country', 'AE', '')$$, 'CD067');
select pg_temp.expect_error($$select * from private.admin_list_feature_flag_changes(0, null)$$, 'CD067');
select pg_temp.expect_error($$select * from private.admin_list_feature_flag_changes(101, null)$$, 'CD067');
select pg_temp.expect_error($$select private.admin_set_feature_flag('Bad Key', 'global', null, true, 'x')$$, '23514');
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'country', 'pk', true, 'x')$$, '23514');
select pg_temp.expect_error($$select private.admin_set_feature_flag('country.enabled', 'planet', null, true, 'x')$$, '23514');

-- 4. The tables stay closed; the worker cannot run the admin functions -------------------------------------------------------------------------
select pg_temp.expect_error($$select * from public.feature_flag_changes$$, '42501');
select pg_temp.expect_error($$update public.feature_flag_changes set reason = 'edited'$$, '42501');
select pg_temp.expect_error($$delete from public.feature_flag_changes$$, '42501');
select pg_temp.expect_error($$insert into public.feature_flags (flag_key, scope, scope_value, enabled) values ('a.b', 'global', null, true)$$, '42501');
reset role;
set local role app_worker;
select pg_temp.expect_error($$select private.admin_set_feature_flag('a.b', 'global', null, true, 'x')$$, '42501');
select pg_temp.expect_error($$select * from private.admin_list_feature_flags()$$, '42501');
select pg_temp.expect_error($$select * from public.feature_flag_changes$$, '42501');
reset role;

rollback;
