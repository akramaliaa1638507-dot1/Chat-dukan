-- Phase 96 (old name 33D part 7): checks for migration 20261205150000_platform_admin_api.sql (the admin role lookup, report reads, hand-entered costs).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/platform_admin_api.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 no privilege, CD070 not allowed, CD071 not found, CD072 already corrected, CD067 bad arguments, CD060 not a person, 23514 check.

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

-- people: a finance admin, an engineer, a support admin, an admin without MFA, a disabled admin, and a plain user -----------------------------
insert into auth.users (id, aud, role, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'authenticated', 'authenticated', 'fin96@example.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'authenticated', 'authenticated', 'eng96@example.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'authenticated', 'authenticated', 'sup96@example.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'authenticated', 'authenticated', 'nomfa96@example.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000005', 'authenticated', 'authenticated', 'off96@example.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000006', 'authenticated', 'authenticated', 'plain96@example.test'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000007', 'authenticated', 'authenticated', 'sa96@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'finance', true, 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'engineer', true, 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'support', true, 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'finance', false, 'active'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000005', 'finance', true, 'disabled'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000007', 'super_admin', true, 'active');
insert into public.platform_reports (kind, period_start, period_end, tables) values ('ai_cost', '2026-12-07', '2026-12-07', '{"version":1}'::jsonb);

-- 1. The role lookup ------------------------------------------------------------------------------------------------------------------------
create function pg_temp.role_of(p_user text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('app.user_id', p_user, true);
  perform set_config('app.actor_type', 'user', true);
  select private.platform_admin_role() into r;
  return r;
end $$;
set local role app_api;
do $$
begin
  if pg_temp.role_of('aaaaaaaa-aaaa-4aaa-8aaa-000000000001') <> 'finance' then raise exception 'finance admin expected'; end if;
  if pg_temp.role_of('aaaaaaaa-aaaa-4aaa-8aaa-000000000007') <> 'super_admin' then raise exception 'super admin expected'; end if;
  if pg_temp.role_of('aaaaaaaa-aaaa-4aaa-8aaa-000000000004') is not null then raise exception 'no MFA must give null'; end if;
  if pg_temp.role_of('aaaaaaaa-aaaa-4aaa-8aaa-000000000005') is not null then raise exception 'a disabled admin must give null'; end if;
  if pg_temp.role_of('aaaaaaaa-aaaa-4aaa-8aaa-000000000006') is not null then raise exception 'a plain user must give null'; end if;
  perform set_config('app.actor_type', 'system', true);
  if private.platform_admin_role() is not null then raise exception 'a non-person actor must give null'; end if;
  perform set_config('app.actor_type', 'user', true);
  perform set_config('app.user_id', '', true);
  if private.platform_admin_role() is not null then raise exception 'no user must give null'; end if;
end $$;
reset role;

-- 2. Roles: reports for finance, engineer, super_admin; costs for finance and super_admin; not support, not a plain user ---------------------
create function pg_temp.as_user(p_user text) returns void language plpgsql as $$
begin
  perform set_config('app.user_id', p_user, true);
  perform set_config('app.actor_type', 'user', true);
end $$;
set local role app_api;
select pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-000000000002');
select count(*) from private.admin_list_platform_reports(null, 10, null);
select pg_temp.expect_error('select count(*) from private.admin_list_platform_costs(null, false)', 'CD070');
select pg_temp.expect_error($q$select private.admin_enter_platform_cost('2026-12-01', 'hosting', 'x', 1, 'USD', null)$q$, 'CD070');
select pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-000000000003');
select pg_temp.expect_error('select count(*) from private.admin_list_platform_reports(null, 10, null)', 'CD070');
select pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-000000000004');
select pg_temp.expect_error('select count(*) from private.admin_list_platform_reports(null, 10, null)', 'CD070');
select pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-000000000006');
select pg_temp.expect_error('select count(*) from private.admin_list_platform_reports(null, 10, null)', 'CD070');
select pg_temp.expect_error('select * from private.admin_get_platform_report(gen_random_uuid())', 'CD070');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error('select count(*) from private.admin_list_platform_reports(null, 10, null)', 'CD070');
reset role;

-- 3. Reports: list, filter, paging arguments, one report, not found ----------------------------------------------------------------------------
set local role app_api;
select pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-000000000001');
do $$
declare n int; rid uuid;
begin
  select count(*) into n from private.admin_list_platform_reports(null, 10, null);
  if n <> 1 then raise exception 'one report expected, got %', n; end if;
  select count(*) into n from private.admin_list_platform_reports('ai_usage', 10, null);
  if n <> 0 then raise exception 'the kind filter must work'; end if;
  select count(*) into n from private.admin_list_platform_reports(null, 10, now() - interval '1 day');
  if n <> 0 then raise exception 'the before filter must work'; end if;
  select report_id into rid from private.admin_list_platform_reports(null, 1, null);
  if (select count(*) from private.admin_get_platform_report(rid)) <> 1 then raise exception 'one report expected'; end if;
end $$;
select pg_temp.expect_error('select * from private.admin_list_platform_reports(null, 0, null)', 'CD067');
select pg_temp.expect_error('select * from private.admin_list_platform_reports(null, 101, null)', 'CD067');
select pg_temp.expect_error($q$select * from private.admin_list_platform_reports('nope', 10, null)$q$, 'CD067');
select pg_temp.expect_error('select * from private.admin_get_platform_report(gen_random_uuid())', 'CD071');

-- 4. Costs: enter, list, correct (new row, old marked), correct twice refused, bad values, nothing deleted ----------------------------------
select private.admin_enter_platform_cost('2026-12-01', 'hosting', 'Railway', 2500, 'USD', 'first');
do $$
declare v_old uuid; v_new uuid; v_entered_by uuid; v_superseded_by uuid; n int;
begin
  select entry_id into v_old from private.admin_list_platform_costs('2026-12-01', false);
  select entered_by into v_entered_by from private.admin_list_platform_costs('2026-12-01', true) where entry_id = v_old;
  if v_entered_by <> 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001' then raise exception 'entered_by must be the signed-in person'; end if;
  v_new := private.admin_correct_platform_cost(v_old, '2026-12-01', 'hosting', 'Railway', 3000, 'USD', 'fixed');
  select count(*) into n from private.admin_list_platform_costs('2026-12-01', false);
  if n <> 1 then raise exception 'only the current entry must be listed, got %', n; end if;
  select count(*) into n from private.admin_list_platform_costs('2026-12-01', true);
  if n <> 2 then raise exception 'with the old ones there must be 2, got %', n; end if;
  select superseded_by into v_superseded_by from private.admin_list_platform_costs('2026-12-01', true) where entry_id = v_old;
  if v_superseded_by is distinct from v_new then raise exception 'the old entry must point at the new one'; end if;
  perform set_config('test.old', v_old::text, true);
  perform set_config('test.new', v_new::text, true);
end $$;
select pg_temp.expect_error(format($q$select private.admin_correct_platform_cost(%L, '2026-12-01', 'hosting', 'Railway', 1, 'USD', null)$q$, current_setting('test.old')), 'CD072');
select pg_temp.expect_error($q$select private.admin_correct_platform_cost(gen_random_uuid(), '2026-12-01', 'hosting', 'Railway', 1, 'USD', null)$q$, 'CD071');
select pg_temp.expect_error($q$select private.admin_enter_platform_cost('2026-12-15', 'hosting', 'x', 1, 'USD', null)$q$, '23514');
select pg_temp.expect_error($q$select private.admin_enter_platform_cost('2026-12-01', 'food', 'x', 1, 'USD', null)$q$, '23514');
select pg_temp.expect_error($q$select private.admin_enter_platform_cost('2026-12-01', 'hosting', 'x', -1, 'USD', null)$q$, '23514');
select pg_temp.expect_error($q$select private.admin_enter_platform_cost('2026-12-01', 'hosting', 'x', 1, 'usd', null)$q$, '23514');
select pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-000000000007');
select private.admin_enter_platform_cost('2026-12-01', 'domain', 'Namecheap', 1200, 'USD', null);
reset role;
do $$
begin
  if (select count(*) from public.platform_cost_entries) <> 3 then raise exception '3 rows expected: two for hosting, one for the domain'; end if;
end $$;

-- 5. Rights: the worker, the platform AI role and anon cannot call any of them; the helper is callable by nobody ---------------------------------
do $$
declare r text;
begin
  foreach r in array array['app_worker', 'app_platform_ai', 'anon', 'authenticated'] loop
    if has_function_privilege(r, 'private.platform_admin_role()', 'EXECUTE')
       or has_function_privilege(r, 'private.admin_enter_platform_cost(date, text, text, bigint, text, text)', 'EXECUTE')
       or has_function_privilege(r, 'private.admin_list_platform_reports(text, integer, timestamptz)', 'EXECUTE') then
      raise exception '% must not call the admin functions', r;
    end if;
  end loop;
  if has_function_privilege('app_api', 'private.platform_admin_require(text[])', 'EXECUTE') then raise exception 'the helper must not be granted'; end if;
  if not has_function_privilege('app_api', 'private.admin_correct_platform_cost(uuid, date, text, text, bigint, text, text)', 'EXECUTE') then raise exception 'app_api must call them'; end if;
end $$;

rollback;
