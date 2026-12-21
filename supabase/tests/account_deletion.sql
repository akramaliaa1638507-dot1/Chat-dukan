-- Phase 159: checks for migration 20261224120000_account_deletion.sql (account deletion, database side).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/account_deletion.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE: CD150 erased_at only by the system, CD151 no person, CD152 not allowed, CD153 already pending, CD154 bad choices, CD155 bad transfer target, CD156 nothing to cancel, 42501 no right, 23514 check.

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

-- People: A sole owner of S1 (member B), C and D both owners of S2, E sole owner of S3 (nobody else), F platform staff, G only a sign-in, H a disabled profile.
insert into auth.users (id, aud, role, email) values
  ('a1000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'a159@example.test'),
  ('a1000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'b159@example.test'),
  ('a1000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'c159@example.test'),
  ('a1000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'd159@example.test'),
  ('a1000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'e159@example.test'),
  ('a1000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'f159@example.test'),
  ('a1000000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', 'g159@example.test'),
  ('a1000000-0000-4000-8000-000000000008', 'authenticated', 'authenticated', 'h159@example.test')
on conflict do nothing;
insert into public.profiles (user_id, display_name, status) values
  ('a1000000-0000-4000-8000-000000000001', 'Ali', 'active'),
  ('a1000000-0000-4000-8000-000000000002', 'Bilal', 'active'),
  ('a1000000-0000-4000-8000-000000000003', 'Chand', 'active'),
  ('a1000000-0000-4000-8000-000000000004', 'Dawood', 'active'),
  ('a1000000-0000-4000-8000-000000000005', 'Esha', 'active'),
  ('a1000000-0000-4000-8000-000000000006', 'Farah', 'active'),
  ('a1000000-0000-4000-8000-000000000007', 'Gul', 'active'),
  ('a1000000-0000-4000-8000-000000000008', 'Hina', 'disabled');
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('a1000000-0000-4000-8000-000000000006', 'support', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('51000000-0000-4000-8000-000000000001', 'Shop One', 'acct-del-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('51000000-0000-4000-8000-000000000002', 'Shop Two', 'acct-del-two', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('51000000-0000-4000-8000-000000000003', 'Shop Three', 'acct-del-three', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'onboarding');
insert into public.memberships (shop_id, user_id, role_id)
select v.shop, v.usr::uuid, r.id from (values
  ('51000000-0000-4000-8000-000000000001'::uuid, 'a1000000-0000-4000-8000-000000000001', 'owner'),
  ('51000000-0000-4000-8000-000000000001'::uuid, 'a1000000-0000-4000-8000-000000000002', 'staff'),
  ('51000000-0000-4000-8000-000000000002'::uuid, 'a1000000-0000-4000-8000-000000000003', 'owner'),
  ('51000000-0000-4000-8000-000000000002'::uuid, 'a1000000-0000-4000-8000-000000000004', 'owner'),
  ('51000000-0000-4000-8000-000000000003'::uuid, 'a1000000-0000-4000-8000-000000000005', 'owner')
) as v(shop, usr, rolekey) join public.roles r on r.key = v.rolekey and r.shop_id is null;

-- 1. The profile is erased in place, and survives the sign-in -----------------------------------------------------------------------------------------------
do $$
begin
  delete from auth.users where id = 'a1000000-0000-4000-8000-000000000007';
  if not exists (select 1 from public.profiles where user_id = 'a1000000-0000-4000-8000-000000000007') then
    raise exception 'the profile must outlive its sign-in (the link to auth.users was dropped)';
  end if;
end $$;
select pg_temp.expect_error($$update public.profiles set erased_at = now() where user_id = 'a1000000-0000-4000-8000-000000000001'$$, 'CD150');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($$update public.profiles set erased_at = now() where user_id = 'a1000000-0000-4000-8000-000000000001'$$, '23514');
update public.profiles set erased_at = now(), display_name = null, locale = null, status = 'disabled' where user_id = 'a1000000-0000-4000-8000-000000000007';

-- 2. The person's functions ----------------------------------------------------------------------------------------------------------------------------------
set local role app_api;
select pg_temp.as_user('a1000000-0000-4000-8000-000000000001');
do $$
begin
  if (select count(*) from private.account_deletion_current()) <> 0 then raise exception 'no request yet'; end if;
  if (select count(*) from private.account_deletion_sole_owner_shops()) <> 1 then raise exception 'A solely owns one shop with one possible new owner'; end if;
  if not exists (select 1 from private.account_deletion_sole_owner_shops() where shop_id = '51000000-0000-4000-8000-000000000001' and candidate_user_id = 'a1000000-0000-4000-8000-000000000002' and candidate_name = 'Bilal') then
    raise exception 'B must be offered as the new owner of shop one';
  end if;
end $$;
select pg_temp.expect_error($$select * from private.request_account_deletion('[]'::jsonb)$$, 'CD154');
select pg_temp.expect_error($$select * from private.request_account_deletion('{"shop_id": "x"}'::jsonb)$$, 'CD154');
select pg_temp.expect_error($$select * from private.request_account_deletion('[{"shop_id": "not-a-uuid", "choice": "close"}]'::jsonb)$$, 'CD154');
select pg_temp.expect_error($$select * from private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "close"}, {"shop_id": "51000000-0000-4000-8000-000000000002", "choice": "close"}]'::jsonb)$$, 'CD154');
select pg_temp.expect_error($$select * from private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "close"}, {"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "close"}]'::jsonb)$$, 'CD154');
select pg_temp.expect_error($$select * from private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "sell"}]'::jsonb)$$, 'CD154');
select pg_temp.expect_error($$select * from private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "transfer", "new_owner_user_id": "a1000000-0000-4000-8000-000000000001"}]'::jsonb)$$, 'CD155');
select pg_temp.expect_error($$select * from private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "transfer", "new_owner_user_id": "a1000000-0000-4000-8000-000000000003"}]'::jsonb)$$, 'CD155');
select pg_temp.expect_error($$select * from private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "transfer"}]'::jsonb)$$, 'CD155');
-- A failed attempt leaves nothing behind.
do $$ begin
  if (select count(*) from private.account_deletion_current()) <> 0 then raise exception 'a refused request must not leave a pending row'; end if;
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.shops where id = '51000000-0000-4000-8000-000000000001' and status <> 'active') then raise exception 'a refused request must not change a shop'; end if;
end $$;

-- 3. Transfer, then cancel ----------------------------------------------------------------------------------------------------------------------------------
set local role app_api;
select pg_temp.as_user('a1000000-0000-4000-8000-000000000001');
do $$
declare v_due timestamptz;
begin
  select due_at into v_due from private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000001", "choice": "transfer", "new_owner_user_id": "a1000000-0000-4000-8000-000000000002"}]'::jsonb);
  if v_due < now() + interval '13 days 23 hours' or v_due > now() + interval '14 days 1 hour' then raise exception 'the wait must be 14 days, got %', v_due; end if;
  if (select count(*) from private.account_deletion_current()) <> 1 then raise exception 'the request must be pending'; end if;
end $$;
select pg_temp.expect_error($$select * from private.request_account_deletion('[]'::jsonb)$$, 'CD153');
reset role;
do $$ begin
  if not exists (select 1 from public.memberships m join public.roles r on r.id = m.role_id where m.shop_id = '51000000-0000-4000-8000-000000000001' and m.user_id = 'a1000000-0000-4000-8000-000000000002' and r.key = 'owner') then
    raise exception 'B must be an owner after the transfer';
  end if;
end $$;
set local role app_api;
select pg_temp.as_user('a1000000-0000-4000-8000-000000000001');
do $$ begin
  if not private.cancel_account_deletion() then raise exception 'cancel must say true'; end if;
  if (select count(*) from private.account_deletion_current()) <> 0 then raise exception 'nothing pending after a cancel'; end if;
end $$;
select pg_temp.expect_error($$select private.cancel_account_deletion()$$, 'CD156');
reset role;
do $$ begin
  if not exists (select 1 from public.memberships m join public.roles r on r.id = m.role_id where m.shop_id = '51000000-0000-4000-8000-000000000001' and m.user_id = 'a1000000-0000-4000-8000-000000000002' and r.key = 'owner') then
    raise exception 'a cancel must not take the shop back from B';
  end if;
end $$;

-- 4. Close a shop, then cancel: the shop gets its old status back -----------------------------------------------------------------------------------------------
set local role app_api;
select pg_temp.as_user('a1000000-0000-4000-8000-000000000005');
do $$ begin
  if not exists (select 1 from private.account_deletion_sole_owner_shops() where shop_id = '51000000-0000-4000-8000-000000000003' and candidate_user_id is null) then
    raise exception 'E solely owns shop three and nobody else can take it';
  end if;
  perform private.request_account_deletion('[{"shop_id": "51000000-0000-4000-8000-000000000003", "choice": "close"}]'::jsonb);
end $$;
reset role;
do $$ begin
  if (select status from public.shops where id = '51000000-0000-4000-8000-000000000003') <> 'closed' then raise exception 'the shop must be closed at once'; end if;
end $$;
set local role app_api;
select pg_temp.as_user('a1000000-0000-4000-8000-000000000005');
select private.cancel_account_deletion();
reset role;
do $$ begin
  if (select status from public.shops where id = '51000000-0000-4000-8000-000000000003') <> 'onboarding' then raise exception 'a cancel must give the shop its old status back'; end if;
end $$;

-- 5. A member who is not the only owner has nothing to choose -----------------------------------------------------------------------------------------------
set local role app_api;
select pg_temp.as_user('a1000000-0000-4000-8000-000000000003');
do $$ begin
  if (select count(*) from private.account_deletion_sole_owner_shops()) <> 0 then raise exception 'C shares ownership of shop two'; end if;
  perform private.request_account_deletion('[]'::jsonb);
  if not private.cancel_account_deletion() then raise exception 'cancel'; end if;
end $$;

-- 6. Who may not, and the closed tables ----------------------------------------------------------------------------------------------------------------------
select pg_temp.as_user('a1000000-0000-4000-8000-000000000006');
select pg_temp.expect_error($$select * from private.request_account_deletion('[]'::jsonb)$$, 'CD152');
select pg_temp.as_user('a1000000-0000-4000-8000-000000000008');
select pg_temp.expect_error($$select * from private.request_account_deletion('[]'::jsonb)$$, 'CD152');
select pg_temp.as_user('a1000000-0000-4000-8000-000000000007');
select pg_temp.expect_error($$select * from private.request_account_deletion('[]'::jsonb)$$, 'CD152');
select set_config('app.user_id', '', true);
select pg_temp.expect_error($$select * from private.account_deletion_current()$$, 'CD151');
select pg_temp.expect_error($$select * from private.account_deletion_sole_owner_shops()$$, 'CD151');
select pg_temp.expect_error($$select * from private.request_account_deletion('[]'::jsonb)$$, 'CD151');
select pg_temp.expect_error($$select private.cancel_account_deletion()$$, 'CD151');
select pg_temp.expect_error($$select * from private.account_deletion_requests$$, '42501');
reset role;
set local role app_worker;
select pg_temp.expect_error($$select * from private.account_deletion_current()$$, '42501');
reset role;
set local role authenticated;
select pg_temp.expect_error($$select * from private.request_account_deletion('[]'::jsonb)$$, '42501');
reset role;

rollback;
