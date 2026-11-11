-- Phase 4B, migration 1: private schema, backend database roles, shared helper functions.
-- Forward-only. Reviewed by reading only: NOT run against a real database yet.

create schema if not exists private;
revoke all on schema private from public;

-- Backend roles (docs/03 section 5). They are created without a login and without a password.
-- The owner turns on login by hand, outside git (see supabase/README.md):
--   alter role app_api    with login password '<long random>';
--   alter role app_worker with login password '<long random>';
-- Both must never bypass row level security. The API refuses to start if its role does.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_api') then
    create role app_api nologin noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'app_worker') then
    create role app_worker nologin noinherit nobypassrls;
  end if;
end
$$;

-- Lets the migration role run "set role app_api" in test scripts.
grant app_api to current_user;
grant app_worker to current_user;

grant usage on schema public to app_api, app_worker;
grant usage on schema private to app_api, app_worker;

-- Request context set by the API at the start of every transaction (transaction local):
--   app.user_id  = verified user from the token
--   app.shop_id  = shop resolved from a real membership, never from client input
-- A missing or empty value gives NULL, so policies that compare with it match no rows (fail closed).
create or replace function private.current_user_id() returns uuid
language sql stable
set search_path = ''
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create or replace function private.current_shop_id() returns uuid
language sql stable
set search_path = ''
as $$ select nullif(current_setting('app.shop_id', true), '')::uuid $$;

revoke all on function private.current_user_id() from public;
revoke all on function private.current_shop_id() from public;
grant execute on function private.current_user_id() to app_api, app_worker;
grant execute on function private.current_shop_id() to app_api, app_worker;

create or replace function private.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end
$$;
