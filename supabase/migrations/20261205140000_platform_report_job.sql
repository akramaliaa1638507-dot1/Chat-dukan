-- Phase 95 (old name 33D part 6), migration 43: what the scheduled report job needs from the database.
-- Forward-only. Written without a database: NOT run. Migrations 39 to 42 are left as they were. What it does:
--   1. Lets the worker switch to the platform AI role INSIDE a transaction (`set local role app_platform_ai`), so the report figures are read with the
--      rights of that role (SELECT on the eight platform_ops views and nothing else), never with the rights of the worker. The role has no login and
--      no password; there is no second connection string. Membership is for `set role` only where the server allows saying so (PostgreSQL 16 and later);
--      on older servers membership also inherits the view rights, which is harmless (class A views only) and is said in the phase report.
--   2. `private.platform_report_agent()`: the id of the platform Company AI agent, but only while it is `active`. The worker has no right on `ai_agents`,
--      so this is the only way the job finds the agent. Null means: switched off, paused or missing.
--   3. `private.platform_reports_to_deliver(days, limit)`: the reports not yet delivered, newest 7 days at most, oldest first. The worker has no right
--      on `platform_reports`; delivery (email) reads through this and marks through `private.mark_platform_report_delivered` (migration 39).
--   4. The 12 month purge: `private.purge_platform_reports()` and `private.purge_platform_ai_runs()`. The guard triggers of migrations 39 and 41
--      already refuse a delete of anything younger than 12 months; these two are the only way to delete the older rows.
-- Nothing else changes: no table, no view, no policy, no trigger, no grant on a table.

-- ---------------------------------------------------------------- 1. the platform AI role, for `set local role`

do $$
begin
  if current_setting('server_version_num')::int >= 160000 then
    execute 'grant app_platform_ai to app_worker with inherit false, set true';
  else
    execute 'grant app_platform_ai to app_worker';
  end if;
end $$;

-- ---------------------------------------------------------------- 2. the platform agent

create function private.platform_report_agent() returns uuid
language plpgsql security definer stable
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'the platform agent is looked up by the system only' using errcode = 'CD060';
  end if;
  select a.id into v_id
  from public.ai_agents a
  where a.scope_type = 'platform' and a.kind = 'company_assistant' and a.status = 'active';
  return v_id;
end
$$;

-- ---------------------------------------------------------------- 3. the reports waiting for delivery

create function private.platform_reports_to_deliver(p_days integer, p_limit integer)
returns table (report_id uuid, kind text, period_start date, period_end date, tables jsonb, narrative text, narrative_checked boolean, created_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'undelivered reports are read by the system only' using errcode = 'CD060';
  end if;
  if p_days is null or p_days not between 1 and 31 or p_limit is null or p_limit not between 1 and 50 then
    raise exception 'days must be 1 to 31 and limit 1 to 50' using errcode = 'CD067';
  end if;
  return query
    select r.id, r.kind, r.period_start, r.period_end, r.tables, r.narrative, r.narrative_checked, r.created_at
    from public.platform_reports r
    where r.delivered_at is null and r.created_at >= now() - make_interval(days => p_days)
    order by r.created_at, r.id
    limit p_limit;
end
$$;

-- ---------------------------------------------------------------- 4. the 12 month purge

create function private.purge_platform_reports() returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'the purge is run by the system only' using errcode = 'CD060';
  end if;
  delete from public.platform_reports where created_at < now() - interval '12 months';
  get diagnostics n = row_count;
  return n;
end
$$;

create function private.purge_platform_ai_runs() returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'the purge is run by the system only' using errcode = 'CD060';
  end if;
  delete from public.platform_ai_runs where created_at < now() - interval '12 months';
  get diagnostics n = row_count;
  return n;
end
$$;

revoke all on function private.platform_report_agent(), private.platform_reports_to_deliver(integer, integer), private.purge_platform_reports(), private.purge_platform_ai_runs() from public;
grant execute on function private.platform_report_agent(), private.platform_reports_to_deliver(integer, integer), private.purge_platform_reports(), private.purge_platform_ai_runs() to app_worker;
