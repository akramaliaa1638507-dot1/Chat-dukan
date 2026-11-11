-- Phase 5, migration 4: what the API needs to know about an account's email confirmation and second factor.
-- Forward-only. Written without a database: NOT run against a real database yet.
--
-- The API role (app_api) has NO access to the auth schema, and must not get any. This one narrow function
-- is the only door: it returns two yes/no answers about ONE user, and only about the user whose id is set
-- as app.user_id for the current transaction (set by the API from the verified token). No emails, no
-- secrets, no factor ids leave the function.
--
-- Assumes Supabase's auth.users.email_confirmed_at and auth.mfa_factors(user_id, status, factor_type)
-- as they were known when this was written. Verify against the real project on the first run
-- (supabase/tests/account_security.sql does that).

create or replace function private.account_security(p_user_id uuid)
returns table (email_verified boolean, mfa_enrolled boolean)
language sql stable security definer
set search_path = ''
as $$
  select
    (u.email_confirmed_at is not null) as email_verified,
    exists (
      select 1
      from auth.mfa_factors f
      where f.user_id = u.id and f.status = 'verified'
    ) as mfa_enrolled
  from auth.users u
  where u.id = p_user_id
    and p_user_id = private.current_user_id()
$$;

revoke all on function private.account_security(uuid) from public;
grant execute on function private.account_security(uuid) to app_api;
-- app_worker gets nothing: background jobs do not decide who may sign in.
