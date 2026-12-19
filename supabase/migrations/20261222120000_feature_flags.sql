-- Phase 146 (old name 54, part 1; migration 59): SERVER-SIDE FEATURE FLAGS, database side (brief item 13, docs/05 section on phase 54). Forward-only. Written without a database: NOT run yet.
-- A flag is a switch the platform team sets: on or off, for everyone (global), for one country, or for one shop. Which flag keys exist and what each does when NO row exists is decided in code (shared/src/feature-flags), not here.
-- Rule of the reader in code: if any row that applies says off, the flag is off (an emergency off for everyone cannot be undone by a shop row); otherwise a row that says on turns it on; with no row the code default decides.
-- Rights: the table is closed to every role (no policy, no grant), like the other platform tables. The backend and the worker read ALL rows through one definer function (a few dozen rows; the backend keeps them in memory for a short time).
-- Nobody writes in this phase. The admin write path (with an audit row) comes in phase 148, so no insert, update or delete right exists for any role now.
-- `scope_value` is a country code for scope `country`, a shop id (text) for scope `shop`, and empty for `global`. It is not a foreign key on purpose: a flag row holds no personal data and a row of a deleted shop is harmless and unused.
-- SQLSTATE: 23514 a flag key, scope or scope value that does not fit its shape.

create table public.feature_flags (
  id uuid primary key default gen_random_uuid(),
  flag_key text not null check (char_length(flag_key) between 3 and 80 and flag_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  scope text not null check (scope in ('global', 'country', 'shop')),
  scope_value text,
  enabled boolean not null,
  note text check (note is null or char_length(note) <= 300),
  -- The staff member who set it (written from phase 148). Emptied if that account goes.
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint feature_flags_scope_value_fits check (
    (scope = 'global' and scope_value is null)
    or (scope = 'country' and scope_value ~ '^[A-Z]{2}$')
    or (scope = 'shop' and scope_value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  )
);
-- One row per flag, scope and value.
create unique index feature_flags_one_row on public.feature_flags (flag_key, scope, coalesce(scope_value, ''));
create trigger feature_flags_updated_at before update on public.feature_flags
  for each row execute function private.set_updated_at();

alter table public.feature_flags enable row level security;
revoke all on public.feature_flags from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The reader. No input: it returns every row, and the code decides which rows apply (so one reading serves many questions).
create function private.feature_flags_read()
returns table (flag_key text, scope text, scope_value text, enabled boolean)
language sql stable security definer
set search_path = ''
as $$
  select f.flag_key, f.scope, f.scope_value, f.enabled from public.feature_flags f order by f.flag_key, f.scope, f.scope_value nulls first;
$$;
revoke all on function private.feature_flags_read() from public;
grant execute on function private.feature_flags_read() to app_api, app_worker;
