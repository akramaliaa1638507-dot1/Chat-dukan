-- Phase 148 (old name 54, part 3; migration 60): the ADMIN WRITE PATH of the feature flags (table of migration 59). Forward-only. Written without a database: NOT run yet.
-- Platform staff read, set and clear flags through four definer functions (granted to `app_api` only, run in the transaction of the signed-in person). Nobody else can touch the table: it stays closed to every role.
-- Roles (checked inside each function by `private.platform_admin_require`, which needs an ACTIVE admin WITH MFA): reading flags and the change log: support, engineer, super_admin. Setting and clearing: engineer, super_admin.
-- Every real change writes one row in `public.feature_flag_changes` (who, which flag, old value, new value, a written reason of 1 to 300 characters) in the same transaction. Setting a flag to the value it already has changes nothing and writes no row.
-- Clearing removes the row, so the flag falls back to the code default (the old value is kept in the log). The log has no update and no delete path: no role has a right on it and no function changes or removes a row.
-- Which flag keys exist and which scopes each allows is checked in the backend (shared/src/feature-flags); the database checks only the shape (migration 59 constraints).
-- SQLSTATE: CD070 not allowed (not an active admin with MFA, or the wrong role), CD071 no such flag row to clear, CD067 a missing or too long reason, a missing value or a bad page size, 23514 a key, scope or value that does not fit its shape.

create table public.feature_flag_changes (
  id uuid primary key default gen_random_uuid(),
  flag_key text not null,
  scope text not null,
  scope_value text,
  -- null old = the flag had no row; null new = the row was cleared.
  old_enabled boolean,
  new_enabled boolean,
  reason text not null check (char_length(reason) between 1 and 300),
  -- The staff member. Emptied if that account goes.
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default clock_timestamp(),
  constraint feature_flag_changes_is_a_change check (old_enabled is distinct from new_enabled)
);
create index feature_flag_changes_recent_idx on public.feature_flag_changes (changed_at desc, id desc);
alter table public.feature_flag_changes enable row level security;
revoke all on public.feature_flag_changes from public, anon, authenticated, app_api, app_worker, app_platform_ai;

create function private.admin_list_feature_flags()
returns table (flag_key text, scope text, scope_value text, enabled boolean, note text, updated_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  return query select f.flag_key, f.scope, f.scope_value, f.enabled, f.note, f.updated_at
    from public.feature_flags f order by f.flag_key, f.scope, f.scope_value nulls first;
end
$$;

create function private.admin_list_feature_flag_changes(p_limit integer, p_before timestamptz)
returns table (id uuid, flag_key text, scope text, scope_value text, old_enabled boolean, new_enabled boolean, reason text, changed_by uuid, changed_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'limit must be 1 to 100' using errcode = 'CD067';
  end if;
  return query select c.id, c.flag_key, c.scope, c.scope_value, c.old_enabled, c.new_enabled, c.reason, c.changed_by, c.changed_at
    from public.feature_flag_changes c where p_before is null or c.changed_at < p_before
    order by c.changed_at desc, c.id desc limit p_limit;
end
$$;

-- Returns true when something changed, false when the flag already had this value.
create function private.admin_set_feature_flag(p_key text, p_scope text, p_scope_value text, p_enabled boolean, p_reason text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_reason text := btrim(p_reason);
  v_old boolean;
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  if p_enabled is null or v_reason is null or char_length(v_reason) < 1 or char_length(v_reason) > 300 then
    raise exception 'a value and a reason of 1 to 300 characters are needed' using errcode = 'CD067';
  end if;
  select f.enabled into v_old from public.feature_flags f
    where f.flag_key = p_key and f.scope = p_scope and coalesce(f.scope_value, '') = coalesce(p_scope_value, '') for update;
  if found and v_old = p_enabled then
    return false;
  end if;
  insert into public.feature_flags (flag_key, scope, scope_value, enabled, updated_by)
    values (p_key, p_scope, p_scope_value, p_enabled, v_user)
    on conflict (flag_key, scope, coalesce(scope_value, '')) do update set enabled = excluded.enabled, updated_by = excluded.updated_by;
  insert into public.feature_flag_changes (flag_key, scope, scope_value, old_enabled, new_enabled, reason, changed_by)
    values (p_key, p_scope, p_scope_value, v_old, p_enabled, v_reason, v_user);
  return true;
end
$$;

-- Removes the row: the flag falls back to the code default.
create function private.admin_clear_feature_flag(p_key text, p_scope text, p_scope_value text, p_reason text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_reason text := btrim(p_reason);
  v_old boolean;
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  if v_reason is null or char_length(v_reason) < 1 or char_length(v_reason) > 300 then
    raise exception 'a reason of 1 to 300 characters is needed' using errcode = 'CD067';
  end if;
  delete from public.feature_flags f
    where f.flag_key = p_key and f.scope = p_scope and coalesce(f.scope_value, '') = coalesce(p_scope_value, '')
    returning f.enabled into v_old;
  if not found then
    raise exception 'no such flag row' using errcode = 'CD071';
  end if;
  insert into public.feature_flag_changes (flag_key, scope, scope_value, old_enabled, new_enabled, reason, changed_by)
    values (p_key, p_scope, p_scope_value, v_old, null, v_reason, v_user);
  return true;
end
$$;

revoke all on function private.admin_list_feature_flags() from public;
revoke all on function private.admin_list_feature_flag_changes(integer, timestamptz) from public;
revoke all on function private.admin_set_feature_flag(text, text, text, boolean, text) from public;
revoke all on function private.admin_clear_feature_flag(text, text, text, text) from public;
grant execute on function private.admin_list_feature_flags() to app_api;
grant execute on function private.admin_list_feature_flag_changes(integer, timestamptz) to app_api;
grant execute on function private.admin_set_feature_flag(text, text, text, boolean, text) to app_api;
grant execute on function private.admin_clear_feature_flag(text, text, text, text) to app_api;
