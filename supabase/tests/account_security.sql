-- Phase 5: checks for private.account_security. Run by hand against a LOCAL Supabase database, after the
-- four migrations and (optionally) isolation.sql:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/account_security.sql
-- Runs inside one transaction and rolls back. Written without a database: NOT run yet.
-- If a column of auth.mfa_factors differs in your Supabase version, fix the insert below first.

begin;

insert into auth.users (id, aud, role, email, email_confirmed_at)
values ('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'authenticated', 'authenticated', 'unconfirmed@example.test', null),
       ('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2', 'authenticated', 'authenticated', 'confirmed@example.test', now()),
       ('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 'authenticated', 'authenticated', 'mfa@example.test', now()),
       ('c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4', 'authenticated', 'authenticated', 'halfway@example.test', now());

-- one verified factor, and one unverified (half-finished) factor
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', 'Phone', 'totp', 'verified', now(), now()),
       (gen_random_uuid(), 'c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4', 'Half', 'totp', 'unverified', now(), now());

set local role app_api;

-- 1. unconfirmed email: not verified, no factor
select set_config('app.user_id', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', true);
do $$
declare r record;
begin
  select * into r from private.account_security('c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1');
  if r.email_verified is not false or r.mfa_enrolled is not false then
    raise exception 'unconfirmed user: expected (false,false) got (%,%)', r.email_verified, r.mfa_enrolled;
  end if;
end $$;

-- 2. confirmed, no factor
select set_config('app.user_id', 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2', true);
do $$
declare r record;
begin
  select * into r from private.account_security('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2');
  if r.email_verified is not true or r.mfa_enrolled is not false then
    raise exception 'confirmed user: expected (true,false) got (%,%)', r.email_verified, r.mfa_enrolled;
  end if;
end $$;

-- 3. confirmed with a verified factor
select set_config('app.user_id', 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', true);
do $$
declare r record;
begin
  select * into r from private.account_security('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3');
  if r.email_verified is not true or r.mfa_enrolled is not true then
    raise exception 'mfa user: expected (true,true) got (%,%)', r.email_verified, r.mfa_enrolled;
  end if;
end $$;

-- 4. an unverified (half-finished) factor does NOT count as enrolled
select set_config('app.user_id', 'c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4', true);
do $$
declare r record;
begin
  select * into r from private.account_security('c4c4c4c4-c4c4-4c4c-8c4c-c4c4c4c4c4c4');
  if r.mfa_enrolled is not false then
    raise exception 'half-finished factor must not count as enrolled';
  end if;
end $$;

-- 5. asking about ANOTHER user returns nothing (the function only answers for app.user_id)
select set_config('app.user_id', 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2', true);
do $$
begin
  if exists (select 1 from private.account_security('c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3')) then
    raise exception 'function answered for a user other than app.user_id';
  end if;
end $$;

-- 6. with no app.user_id the function answers nothing (fail closed)
select set_config('app.user_id', '', true);
do $$
begin
  if exists (select 1 from private.account_security('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2')) then
    raise exception 'function answered without app.user_id';
  end if;
end $$;

-- 7. app_api cannot read the auth schema directly
do $$
begin
  begin
    perform 1 from auth.mfa_factors limit 1;
    raise exception 'app_api must not be able to read auth.mfa_factors';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- 8. app_worker cannot call the function
reset role;
set local role app_worker;
do $$
begin
  begin
    perform * from private.account_security('c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2');
    raise exception 'app_worker must not be able to call private.account_security';
  exception when insufficient_privilege then
    null;
  end;
end $$;

reset role;
do $$ begin raise notice 'account_security checks passed'; end $$;
rollback;
