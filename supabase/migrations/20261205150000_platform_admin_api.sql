-- Phase 96 (old name 33D part 7), migration 44: the database side of the admin API of the Company AI reports and hand-entered costs.
-- Forward-only. Written without a database: NOT run. Migrations 39 to 43 are left as they were. What it does:
--   1. `private.platform_admin_role()`: the role of the signed-in person in `private.admin_users`, only while the row is `active` AND `mfa_enrolled`.
--      Null otherwise (fail closed). `private.admin_users` stays closed to every backend role; this is the only way the API asks about it.
--   2. Reading reports: `admin_list_platform_reports`, `admin_get_platform_report` (roles finance, engineer, super_admin).
--   3. Hand-entered costs (decision D14, owner answers of 2026-12-05): `admin_list_platform_costs`, `admin_enter_platform_cost`,
--      `admin_correct_platform_cost` (roles finance and super_admin only). A correction adds a new row and marks the old one superseded; nothing is deleted.
-- Every function checks the actor is a PERSON (`app.actor_type` = user, set by the API transaction of the signed-in user) and the role, itself.
-- Granted to `app_api` only. No table, view, policy or trigger is created or changed; the guard triggers of migration 39 still apply to every write.
-- Error codes: CD070 not allowed (not an admin, wrong role, no MFA), CD071 not found, CD072 already corrected, CD067 bad arguments.

create function private.platform_admin_role() returns text
language plpgsql security definer stable
set search_path = ''
as $$
declare
  v_user uuid;
  v_role text;
begin
  if private.current_actor_type() <> 'user' then
    return null;
  end if;
  v_user := nullif(current_setting('app.user_id', true), '')::uuid;
  if v_user is null then
    return null;
  end if;
  select a.role into v_role from private.admin_users a where a.user_id = v_user and a.status = 'active' and a.mfa_enrolled;
  return v_role;
end
$$;

-- Internal: the role of the caller, or CD070 when it is not one of `p_roles`. Not granted to anyone (the other definer functions call it).
create function private.platform_admin_require(p_roles text[]) returns text
language plpgsql security definer stable
set search_path = ''
as $$
declare
  v_role text := private.platform_admin_role();
begin
  if v_role is null or not (v_role = any (p_roles)) then
    raise exception 'not allowed' using errcode = 'CD070';
  end if;
  return v_role;
end
$$;

create function private.admin_list_platform_reports(p_kind text, p_limit integer, p_before timestamptz)
returns table (report_id uuid, kind text, period_start date, period_end date, has_narrative boolean, narrative_checked boolean, delivered_at timestamptz, created_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'engineer', 'super_admin']);
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'limit must be 1 to 100' using errcode = 'CD067';
  end if;
  if p_kind is not null and p_kind not in ('ai_cost', 'ai_usage', 'platform_health', 'ai_provider') then
    raise exception 'unknown report kind' using errcode = 'CD067';
  end if;
  return query
    select r.id, r.kind, r.period_start, r.period_end, r.narrative is not null, r.narrative_checked, r.delivered_at, r.created_at
    from public.platform_reports r
    where (p_kind is null or r.kind = p_kind) and (p_before is null or r.created_at < p_before)
    order by r.created_at desc, r.id desc
    limit p_limit;
end
$$;

create function private.admin_get_platform_report(p_id uuid)
returns table (report_id uuid, kind text, period_start date, period_end date, tables jsonb, narrative text, narrative_checked boolean, delivered_at timestamptz, created_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'engineer', 'super_admin']);
  return query
    select r.id, r.kind, r.period_start, r.period_end, r.tables, r.narrative, r.narrative_checked, r.delivered_at, r.created_at
    from public.platform_reports r where r.id = p_id;
  if not found then
    raise exception 'report not found' using errcode = 'CD071';
  end if;
end
$$;

create function private.admin_list_platform_costs(p_month date, p_include_old boolean)
returns table (entry_id uuid, period_month date, category text, vendor text, amount_minor bigint, currency text, note text, entered_by uuid, entered_at timestamptz, superseded_by uuid)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  if p_month is not null and extract(day from p_month) <> 1 then
    raise exception 'the month must be the first day of a month' using errcode = 'CD067';
  end if;
  return query
    select c.id, c.period_month, c.category, c.vendor, c.amount_minor, c.currency, c.note, c.entered_by, c.entered_at, c.superseded_by
    from public.platform_cost_entries c
    where (p_month is null or c.period_month = p_month) and (coalesce(p_include_old, false) or c.superseded_by is null)
    order by c.period_month desc, c.category, c.entered_at desc, c.id
    limit 500;
end
$$;

create function private.admin_enter_platform_cost(p_month date, p_category text, p_vendor text, p_amount bigint, p_currency text, p_note text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, note, entered_by)
  values (p_month, p_category, p_vendor, p_amount, p_currency, p_note, nullif(current_setting('app.user_id', true), '')::uuid)
  returning id into v_id;
  return v_id;
end
$$;

create function private.admin_correct_platform_cost(p_old uuid, p_month date, p_category text, p_vendor text, p_amount bigint, p_currency text, p_note text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_new uuid;
  v_superseded uuid;
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  select c.superseded_by into v_superseded from public.platform_cost_entries c where c.id = p_old for update;
  if not found then
    raise exception 'cost entry not found' using errcode = 'CD071';
  end if;
  if v_superseded is not null then
    raise exception 'this entry was already corrected; correct the newer one' using errcode = 'CD072';
  end if;
  insert into public.platform_cost_entries (period_month, category, vendor, amount_minor, currency, note, entered_by)
  values (p_month, p_category, p_vendor, p_amount, p_currency, p_note, nullif(current_setting('app.user_id', true), '')::uuid)
  returning id into v_new;
  update public.platform_cost_entries set superseded_by = v_new where id = p_old;
  return v_new;
end
$$;

revoke all on function private.platform_admin_role(), private.platform_admin_require(text[]),
  private.admin_list_platform_reports(text, integer, timestamptz), private.admin_get_platform_report(uuid),
  private.admin_list_platform_costs(date, boolean), private.admin_enter_platform_cost(date, text, text, bigint, text, text),
  private.admin_correct_platform_cost(uuid, date, text, text, bigint, text, text) from public;
grant execute on function private.platform_admin_role(), private.admin_list_platform_reports(text, integer, timestamptz), private.admin_get_platform_report(uuid),
  private.admin_list_platform_costs(date, boolean), private.admin_enter_platform_cost(date, text, text, bigint, text, text),
  private.admin_correct_platform_cost(uuid, date, text, text, bigint, text, text) to app_api;
