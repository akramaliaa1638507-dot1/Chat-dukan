-- Phase 89 (old name 33D-1), migration 39: the database foundation of the early Company AI reports (docs/05 section 9.7, docs/01 section 17.3).
-- Forward-only. Written without a database: NOT run. Two PLATFORM tables (no shop_id), closed to every backend role like private.admin_users:
--   1. platform_cost_entries: costs a person enters by hand (hosting, database, email, sms, domain, other). Entered by a person only, corrected by
--      adding a row and marking the old one superseded, never deleted. NO write path exists yet: the admin sign-in that decides which staff may
--      enter costs comes with the admin phases (brief item 410). Until then only the table owner can write, and only as a person.
--   2. platform_reports: one stored report per kind and period: the figures the BACKEND built (`tables`), the narrative the model wrote from them
--      and whether the consistency check accepted it, and when it was delivered. The report job (a later phase) writes through three narrow
--      functions granted to `app_worker` only; the table itself has no grant for anybody. Kept 12 months.
-- What this migration does NOT do: the `platform_ops` views, the rights of `app_platform_ai`, the report builders, the job, the email and the
-- admin routes. Each is its own later phase (brief item 410). Nothing here is reachable by a shop, a client or the AI.

-- ---------------------------------------------------------------- 1. platform_cost_entries

create table public.platform_cost_entries (
  id uuid primary key default gen_random_uuid(),
  period_month date not null check (extract(day from period_month) = 1),
  category text not null check (category in ('hosting', 'database', 'email', 'sms', 'domain', 'other')),
  vendor text not null check (char_length(vendor) between 1 and 80),
  amount_minor bigint not null check (amount_minor between 0 and 1000000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  note text check (note is null or char_length(note) <= 500),
  entered_by uuid not null references auth.users (id) on delete restrict,
  entered_at timestamptz not null default now(),
  -- A correction adds a new row and points the old one at it. The old row stays as the record of what was entered before.
  superseded_by uuid references public.platform_cost_entries (id) on delete restrict,
  constraint platform_cost_entries_not_self check (superseded_by is null or superseded_by <> id)
);
create index platform_cost_entries_current on public.platform_cost_entries (period_month, category) where superseded_by is null;

create function private.platform_cost_entries_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'a cost entry is never deleted: correct it with a new entry' using errcode = 'CD064';
  end if;
  -- A person, as themselves. A missing or unknown actor is refused too (fail closed), like the human-only rule of migration 6.
  if private.current_actor_type() <> 'user' then
    raise exception 'cost entries are entered and corrected by a person only' using errcode = 'CD060';
  end if;
  if tg_op = 'INSERT' then
    if new.entered_by is distinct from nullif(current_setting('app.user_id', true), '')::uuid then
      raise exception 'a cost entry must name the person entering it' using errcode = 'CD060';
    end if;
    if new.superseded_by is not null then
      raise exception 'a new cost entry is not superseded' using errcode = 'CD062';
    end if;
    return new;
  end if;
  -- UPDATE: the only change allowed is marking the row superseded, once, by a newer row.
  if new.id <> old.id or new.period_month <> old.period_month or new.category <> old.category or new.vendor <> old.vendor
     or new.amount_minor <> old.amount_minor or new.currency <> old.currency or new.note is distinct from old.note
     or new.entered_by <> old.entered_by or new.entered_at <> old.entered_at then
    raise exception 'a cost entry can not be changed: correct it with a new entry' using errcode = 'CD061';
  end if;
  if old.superseded_by is not null or new.superseded_by is null then
    raise exception 'a cost entry is marked superseded once, and never un-marked' using errcode = 'CD062';
  end if;
  if not exists (
    select 1 from public.platform_cost_entries t
    where t.id = new.superseded_by and t.id <> old.id and t.entered_at >= old.entered_at and t.superseded_by is distinct from old.id
  ) then
    raise exception 'a cost entry can only be superseded by a newer, different entry' using errcode = 'CD063';
  end if;
  return new;
end
$$;
revoke all on function private.platform_cost_entries_guard() from public;
create trigger platform_cost_entries_guard before insert or update or delete on public.platform_cost_entries
  for each row execute function private.platform_cost_entries_guard();
create trigger platform_cost_entries_no_truncate before truncate on public.platform_cost_entries
  for each statement execute function private.platform_cost_entries_guard();

-- ---------------------------------------------------------------- 2. platform_reports

create table public.platform_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('ai_cost', 'ai_usage', 'platform_health', 'ai_provider')),
  period_start date not null,
  period_end date not null,
  -- The figures the backend built. An object, at most 256 KB. The narrative may only repeat what is in here.
  tables jsonb not null check (jsonb_typeof(tables) = 'object' and pg_column_size(tables) <= 262144),
  narrative text check (narrative is null or char_length(narrative) between 1 and 20000),
  -- True only when the consistency check accepted the narrative (docs/05 section 9.7 item 5). Without it the report goes out as tables only.
  narrative_checked boolean not null default false,
  delivered_at timestamptz,
  created_by_agent_id uuid references public.ai_agents (id) on delete restrict,
  -- Deviation from docs/01: the 12 month retention needs a creation time.
  created_at timestamptz not null default now(),
  constraint platform_reports_period check (period_end >= period_start),
  constraint platform_reports_checked_needs_narrative check (not narrative_checked or narrative is not null),
  -- One report per kind and period: the scheduled job can run twice and the second run finds the first.
  constraint platform_reports_once_per_period unique (kind, period_start, period_end)
);
create index platform_reports_created on public.platform_reports (created_at);

create function private.platform_reports_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Only the 12 month retention may remove a report.
    if old.created_at >= now() - interval '12 months' then
      raise exception 'a report is kept for 12 months' using errcode = 'CD064';
    end if;
    return old;
  end if;
  if tg_op = 'TRUNCATE' then
    raise exception 'reports are not truncated' using errcode = 'CD064';
  end if;
  if tg_op = 'INSERT' then
    if new.created_by_agent_id is not null and not exists (
      select 1 from public.ai_agents a where a.id = new.created_by_agent_id and a.scope_type = 'platform' and a.kind = 'company_assistant'
    ) then
      raise exception 'a report is created by the platform Company AI agent or by nobody' using errcode = 'CD065';
    end if;
    if new.narrative is not null or new.narrative_checked or new.delivered_at is not null then
      raise exception 'a new report holds only its figures; the narrative and the delivery come later' using errcode = 'CD062';
    end if;
    return new;
  end if;
  -- UPDATE: the figures never change; the narrative is set once, the delivery is set once.
  if new.id <> old.id or new.kind <> old.kind or new.period_start <> old.period_start or new.period_end <> old.period_end
     or new.tables <> old.tables or new.created_by_agent_id is distinct from old.created_by_agent_id or new.created_at <> old.created_at then
    raise exception 'the figures of a report never change' using errcode = 'CD061';
  end if;
  if (old.narrative is not null and (new.narrative is distinct from old.narrative or new.narrative_checked is distinct from old.narrative_checked))
     or (old.delivered_at is not null and new.delivered_at is distinct from old.delivered_at) then
    raise exception 'the narrative and the delivery of a report are set once' using errcode = 'CD062';
  end if;
  return new;
end
$$;
revoke all on function private.platform_reports_guard() from public;
create trigger platform_reports_guard before insert or update or delete on public.platform_reports
  for each row execute function private.platform_reports_guard();
create trigger platform_reports_no_truncate before truncate on public.platform_reports
  for each statement execute function private.platform_reports_guard();

-- ---------------------------------------------------------------- 3. rights and row security: closed to every backend role

alter table public.platform_cost_entries enable row level security;
alter table public.platform_reports enable row level security;
revoke all on public.platform_cost_entries, public.platform_reports from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- ---------------------------------------------------------------- 4. the only way the report job writes: three narrow functions, worker only

-- Stores the figures of a new report. Returns the id, and whether this call created it (false: the report of that kind and period already existed,
-- so a second run of the job finds the first and does nothing).
create function private.store_platform_report(p_kind text, p_period_start date, p_period_end date, p_tables jsonb, p_agent uuid)
returns table (report_id uuid, created boolean)
language plpgsql security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'reports are stored by the system only' using errcode = 'CD060';
  end if;
  insert into public.platform_reports (kind, period_start, period_end, tables, created_by_agent_id)
  values (p_kind, p_period_start, p_period_end, p_tables, p_agent)
  on conflict on constraint platform_reports_once_per_period do nothing
  returning id into v_id;
  if v_id is not null then
    return query select v_id, true;
  else
    return query select r.id, false from public.platform_reports r where r.kind = p_kind and r.period_start = p_period_start and r.period_end = p_period_end;
  end if;
end
$$;

-- Sets the narrative once (checked: true only when the consistency check accepted it).
create function private.finish_platform_report(p_id uuid, p_narrative text, p_checked boolean) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'reports are finished by the system only' using errcode = 'CD060';
  end if;
  update public.platform_reports set narrative = p_narrative, narrative_checked = coalesce(p_checked, false) where id = p_id and narrative is null;
  if not found then
    raise exception 'report not found or its narrative is already set' using errcode = 'CD066';
  end if;
end
$$;

create function private.mark_platform_report_delivered(p_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'delivery is marked by the system only' using errcode = 'CD060';
  end if;
  update public.platform_reports set delivered_at = now() where id = p_id and delivered_at is null;
  if not found then
    raise exception 'report not found or already delivered' using errcode = 'CD066';
  end if;
end
$$;

revoke all on function private.store_platform_report(text, date, date, jsonb, uuid), private.finish_platform_report(uuid, text, boolean), private.mark_platform_report_delivered(uuid) from public;
grant execute on function private.store_platform_report(text, date, date, jsonb, uuid), private.finish_platform_report(uuid, text, boolean), private.mark_platform_report_delivered(uuid) to app_worker;
