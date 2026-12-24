-- Phase 161: checks for migration 20261225120000_account_erase.sql (the erase after the wait).
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/account_erase.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE: CD157 not the system, CD158 not waiting or not due, CD159 profile not erased, CD152 staff, 22023 bad limit.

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

-- People: A sole owner of S1 that is now closed by the erase (B left), C and D owners of S2, E member of S2, F platform staff.
insert into auth.users (id, aud, role, email) values
  ('a2000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'a161@example.test'),
  ('a2000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'c161@example.test'),
  ('a2000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'd161@example.test'),
  ('a2000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'e161@example.test'),
  ('a2000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'f161@example.test')
on conflict do nothing;
insert into public.profiles (user_id, display_name, locale, status) values
  ('a2000000-0000-4000-8000-000000000001', 'Ali', 'ur', 'active'),
  ('a2000000-0000-4000-8000-000000000003', 'Chand', 'ur', 'active'),
  ('a2000000-0000-4000-8000-000000000004', 'Dawood', 'ur', 'active'),
  ('a2000000-0000-4000-8000-000000000005', 'Esha', 'ur', 'active'),
  ('a2000000-0000-4000-8000-000000000006', 'Farah', 'ur', 'active');
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('a2000000-0000-4000-8000-000000000006', 'support', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('52000000-0000-4000-8000-000000000001', 'Shop One', 'acct-erase-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('52000000-0000-4000-8000-000000000002', 'Shop Two', 'acct-erase-two', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.memberships (shop_id, user_id, role_id)
select v.shop, v.usr::uuid, r.id from (values
  ('52000000-0000-4000-8000-000000000001'::uuid, 'a2000000-0000-4000-8000-000000000001', 'owner'),
  ('52000000-0000-4000-8000-000000000002'::uuid, 'a2000000-0000-4000-8000-000000000001', 'owner'),
  ('52000000-0000-4000-8000-000000000002'::uuid, 'a2000000-0000-4000-8000-000000000003', 'owner'),
  ('52000000-0000-4000-8000-000000000002'::uuid, 'a2000000-0000-4000-8000-000000000005', 'staff')
) as v(shop, usr, rolekey) join public.roles r on r.key = v.rolekey and r.shop_id is null;
insert into private.request_keys (user_id, key, shop_id) values ('a2000000-0000-4000-8000-000000000001', gen_random_uuid(), '52000000-0000-4000-8000-000000000001');
-- Requests: A is due, C is not due yet, E is due but the person is not staff, F (staff) is due.
insert into private.account_deletion_requests (user_id, requested_at, due_at) values
  ('a2000000-0000-4000-8000-000000000001', now() - interval '15 days', now() - interval '1 day'),
  ('a2000000-0000-4000-8000-000000000003', now() - interval '1 day', now() + interval '13 days'),
  ('a2000000-0000-4000-8000-000000000006', now() - interval '15 days', now() - interval '1 day');

-- 1. Only the system may call the three functions ---------------------------------------------------------------------------------------------------------------
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($$select * from private.account_deletions_due(10)$$, 'CD157');
select pg_temp.expect_error($$select private.erase_account(gen_random_uuid())$$, 'CD157');
select pg_temp.expect_error($$select private.complete_account_deletion(gen_random_uuid())$$, 'CD157');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($$select * from private.account_deletions_due(0)$$, '22023');
select pg_temp.expect_error($$select * from private.account_deletions_due(101)$$, '22023');

-- 2. The due list holds the due requests only ---------------------------------------------------------------------------------------------------------------------
do $$
declare n integer;
begin
  select count(*) into n from private.account_deletions_due(100) where user_id in ('a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000006');
  if n <> 2 then raise exception 'expected 2 due requests among the fixtures (A and F), got %', n; end if;
end $$;

-- 3. Refusals ---------------------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($$select private.erase_account(gen_random_uuid())$$, 'CD158');
select pg_temp.expect_error($$select private.erase_account((select id from private.account_deletion_requests where user_id = 'a2000000-0000-4000-8000-000000000003'))$$, 'CD158');
select pg_temp.expect_error($$select private.erase_account((select id from private.account_deletion_requests where user_id = 'a2000000-0000-4000-8000-000000000006'))$$, 'CD152');
select pg_temp.expect_error($$select private.complete_account_deletion((select id from private.account_deletion_requests where user_id = 'a2000000-0000-4000-8000-000000000001'))$$, 'CD159');

-- 4. The erase of A: S1 (A the only owner) is closed and the membership stays; in S2 (C is another owner) A's membership is removed -------------------------------
do $$
declare
  v_req uuid := (select id from private.account_deletion_requests where user_id = 'a2000000-0000-4000-8000-000000000001');
  v_out jsonb;
begin
  v_out := private.erase_account(v_req);
  if (v_out ->> 'memberships_removed')::int <> 1 or (v_out ->> 'memberships_kept')::int <> 1 or (v_out ->> 'shops_closed')::int <> 1 then
    raise exception 'unexpected counts: %', v_out;
  end if;
  if (select status from public.shops where id = '52000000-0000-4000-8000-000000000001') <> 'closed' then raise exception 'S1 must be closed'; end if;
  if (select status from public.shops where id = '52000000-0000-4000-8000-000000000002') <> 'active' then raise exception 'S2 must stay active'; end if;
  if exists (select 1 from public.memberships where user_id = 'a2000000-0000-4000-8000-000000000001' and shop_id = '52000000-0000-4000-8000-000000000002') then raise exception 'membership of S2 must be gone'; end if;
  if exists (select 1 from private.request_keys where user_id = 'a2000000-0000-4000-8000-000000000001') then raise exception 'request keys must be gone'; end if;
  if not exists (select 1 from public.profiles where user_id = 'a2000000-0000-4000-8000-000000000001' and display_name is null and locale is null and status = 'disabled' and erased_at is not null) then raise exception 'profile must be empty and marked'; end if;
  -- C and E are untouched.
  if not exists (select 1 from public.profiles where user_id = 'a2000000-0000-4000-8000-000000000003' and display_name = 'Chand' and erased_at is null) then raise exception 'C must be untouched'; end if;
  if (select count(*) from public.memberships where shop_id = '52000000-0000-4000-8000-000000000002') <> 2 then raise exception 'S2 must keep C and E'; end if;
  -- A repeat changes nothing and does not move erased_at.
  declare v_t timestamptz := (select erased_at from public.profiles where user_id = 'a2000000-0000-4000-8000-000000000001');
  begin
    v_out := private.erase_account(v_req);
    if (select erased_at from public.profiles where user_id = 'a2000000-0000-4000-8000-000000000001') <> v_t then raise exception 'erased_at must not move'; end if;
  end;
end $$;

-- 5. The done mark ----------------------------------------------------------------------------------------------------------------------------------------------------
do $$
declare v_req uuid := (select id from private.account_deletion_requests where user_id = 'a2000000-0000-4000-8000-000000000001');
begin
  if private.complete_account_deletion(v_req) is distinct from true then raise exception 'first completion must return true'; end if;
  if private.complete_account_deletion(v_req) is distinct from false then raise exception 'second completion must return false'; end if;
  if not exists (select 1 from private.account_deletion_requests where id = v_req and status = 'done' and completed_at is not null) then raise exception 'request must be done'; end if;
end $$;
select pg_temp.expect_error($$select private.erase_account((select id from private.account_deletion_requests where user_id = 'a2000000-0000-4000-8000-000000000001'))$$, 'CD158');

rollback;
