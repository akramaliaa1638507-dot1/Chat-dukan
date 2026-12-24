-- Phase 170 (old name 40 part 1), migration 65: THE COURIER BOOKING TABLES. Forward-only. Written without a database: NOT run yet.
-- Rules as code that exist already: `backend/src/logistics/recovery.ts` (phase 40A: booking attempt states and the recovery decisions; "a timeout is not a failure").
-- This migration gives those rules a home in the database, for a delivery whose method is `courier` (phase 116). Three tenant tables:
--   1. delivery_jobs: ONE live job per courier delivery: which courier, the provider's booking id and tracking number once known, the attempts made, why a person must step in.
--   2. booking_attempts: ONE row per call to the courier's booking API, with OUR reference (the idempotency reference the courier recognises). The state machine of
--      `recovery.ts` (pending, sent, confirmed, failed, uncertain, reconciled_found, reconciled_not_found) is repeated by a trigger; the rules code is compared with it by a test.
--      At most ONE open attempt per job (pending, sent or uncertain): a second booking cannot start while the first is not settled. An attempt has at most one job-wide number.
--   3. tracking_events: what the courier told us (append only, de-duplicated per courier and event id), with the delivery status it maps to. This phase only STORES them;
--      the reaction of the delivery to them is a later phase.
-- WHO WRITES: only the worker (actor `system`). The API roles can read (a member with `delivery.assign`), never write: a merchant's "dispatch" or "cancel" is an outbox event
-- that the worker handles (a later phase). No address, name or phone is stored here (the address stays in the order and goes to the courier at booking time).
-- NOT in this phase: the adapter port and a fake adapter, the booking worker, the webhook, routes and screens (phases 171 and later); the delivery state machine is not changed.
-- Error codes: CD160 events append only, CD161 not the system, CD162 identity or frozen fields, CD163 invalid move, CD164 job rules (reason, booking id, attempts), CD165 attempt rules.

create table public.delivery_jobs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  delivery_id uuid not null,
  courier_key text not null check (courier_key ~ '^[a-z0-9_]{1,40}$'),
  -- The selection record that chose this courier (phase 40A). Kept as a plain id: the selection table is append only and may be purged on its own schedule.
  selection_id uuid,
  status text not null default 'queued' check (status in ('queued', 'booking', 'booked', 'held', 'failed', 'cancelled')),
  hold_reason text check (hold_reason is null or char_length(hold_reason) between 1 and 300),
  booking_ref text check (booking_ref is null or char_length(booking_ref) between 1 and 120),
  tracking_number text check (tracking_number is null or char_length(tracking_number) between 1 and 120),
  attempts_made integer not null default 0 check (attempts_made between 0 and 10),
  max_attempts integer not null default 2 check (max_attempts between 1 and 5),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint delivery_jobs_shop_id_id_key unique (shop_id, id),
  constraint delivery_jobs_delivery_fk foreign key (shop_id, delivery_id) references public.deliveries (shop_id, id) on delete cascade,
  constraint delivery_jobs_booked_has_ref check (status <> 'booked' or booking_ref is not null),
  constraint delivery_jobs_held_has_reason check (status <> 'held' or hold_reason is not null),
  constraint delivery_jobs_attempts_within_max check (attempts_made <= max_attempts + 5)
);
-- One live job per delivery: a second booking of the same delivery is impossible while one is queued, being booked, booked or waiting for a person.
create unique index delivery_jobs_one_live_per_delivery on public.delivery_jobs (shop_id, delivery_id) where status in ('queued', 'booking', 'booked', 'held');
create index delivery_jobs_by_status on public.delivery_jobs (shop_id, status, created_at);
-- A provider's booking id belongs to one job (never two live jobs with the same courier booking).
create unique index delivery_jobs_booking_ref_key on public.delivery_jobs (shop_id, courier_key, booking_ref) where booking_ref is not null;

create table public.booking_attempts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  job_id uuid not null,
  attempt_no integer not null check (attempt_no between 1 and 10),
  courier_key text not null check (courier_key ~ '^[a-z0-9_]{1,40}$'),
  -- OUR reference, sent to the courier so that a repeated call or a lookup finds the same booking. Letters, digits, dash, underscore.
  our_reference text not null check (our_reference ~ '^[A-Za-z0-9_-]{8,64}$'),
  status text not null default 'pending' check (status in ('pending', 'sent', 'confirmed', 'failed', 'uncertain', 'reconciled_found', 'reconciled_not_found')),
  provider_booking_id text check (provider_booking_id is null or char_length(provider_booking_id) between 1 and 120),
  error_code text check (error_code is null or error_code ~ '^[a-z0-9_]{1,60}$'),
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  finished_at timestamptz,
  constraint booking_attempts_job_fk foreign key (shop_id, job_id) references public.delivery_jobs (shop_id, id) on delete cascade,
  constraint booking_attempts_job_no_key unique (shop_id, job_id, attempt_no),
  constraint booking_attempts_reference_key unique (shop_id, courier_key, our_reference),
  constraint booking_attempts_found_has_id check (status not in ('confirmed', 'reconciled_found') or provider_booking_id is not null),
  constraint booking_attempts_failed_has_code check (status <> 'failed' or error_code is not null)
);
-- At most one OPEN attempt per job: the earlier one must be settled (confirmed, failed or reconciled) before another starts.
create unique index booking_attempts_one_open_per_job on public.booking_attempts (shop_id, job_id) where status in ('pending', 'sent', 'uncertain');

create table public.tracking_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  job_id uuid not null,
  courier_key text not null check (courier_key ~ '^[a-z0-9_]{1,40}$'),
  -- The courier's own id of this event, so a repeated webhook is stored once.
  provider_event_id text not null check (char_length(provider_event_id) between 1 and 120),
  provider_status text not null check (char_length(provider_status) between 1 and 80),
  -- The delivery status this event means, or null when it has no meaning for us (kept for the record only).
  mapped_status text check (mapped_status is null or mapped_status in ('picked_up', 'in_transit', 'delivered', 'failed', 'returned', 'cancelled')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  constraint tracking_events_job_fk foreign key (shop_id, job_id) references public.delivery_jobs (shop_id, id) on delete cascade,
  constraint tracking_events_once_key unique (shop_id, courier_key, provider_event_id)
);
create index tracking_events_by_job on public.tracking_events (shop_id, job_id, occurred_at);

-- ---------------------------------------------------------------- guards

-- Only the system writes any of the three tables (the worker, inside the shop of the job).
create function private.courier_booking_system_only() returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'only the system writes courier bookings' using errcode = 'CD161';
  end if;
end
$$;
revoke all on function private.courier_booking_system_only() from public;
-- The guard triggers below run with the caller's rights, so both backend roles must be allowed to call it (it only raises CD161 for a non-system actor).
grant execute on function private.courier_booking_system_only() to app_api, app_worker;

-- delivery_jobs: opening, frozen identity, the move table, the reason and booking id rules, the version.
create function private.delivery_jobs_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_method text;
  v_ok boolean;
begin
  perform private.courier_booking_system_only();
  if tg_op = 'INSERT' then
    select d.method into v_method from public.deliveries d where d.shop_id = new.shop_id and d.id = new.delivery_id;
    if v_method is distinct from 'courier' then
      raise exception 'a job belongs to a courier delivery' using errcode = 'CD164';
    end if;
    if new.status <> 'queued' or new.attempts_made <> 0 or new.booking_ref is not null or new.tracking_number is not null or new.hold_reason is not null then
      raise exception 'a job starts queued and empty' using errcode = 'CD164';
    end if;
    new.version := 1;
    return new;
  end if;
  if new.id is distinct from old.id or new.shop_id is distinct from old.shop_id or new.delivery_id is distinct from old.delivery_id
     or new.courier_key is distinct from old.courier_key or new.selection_id is distinct from old.selection_id or new.created_at is distinct from old.created_at then
    raise exception 'job identity is frozen' using errcode = 'CD162';
  end if;
  if new.version is distinct from old.version then
    raise exception 'version is set by the trigger' using errcode = 'CD162';
  end if;
  if new.max_attempts is distinct from old.max_attempts then
    raise exception 'max attempts is fixed when the job is opened' using errcode = 'CD162';
  end if;
  if new.attempts_made < old.attempts_made then
    raise exception 'attempts only grow' using errcode = 'CD164';
  end if;
  if old.booking_ref is not null and new.booking_ref is distinct from old.booking_ref then
    raise exception 'a booking id is never replaced' using errcode = 'CD164';
  end if;
  if new.status is distinct from old.status then
    v_ok := case old.status
      when 'queued' then new.status in ('booking', 'held', 'cancelled')
      when 'booking' then new.status in ('booked', 'held', 'failed', 'queued')
      when 'booked' then new.status in ('cancelled', 'failed')
      when 'held' then new.status in ('queued', 'failed', 'cancelled')
      else false end;
    if not v_ok then
      raise exception 'job move % to % is not allowed', old.status, new.status using errcode = 'CD163';
    end if;
    if new.status <> 'held' then
      new.hold_reason := null;
    end if;
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function private.delivery_jobs_guard() from public;
create trigger delivery_jobs_guard before insert or update on public.delivery_jobs for each row execute function private.delivery_jobs_guard();
create function private.delivery_jobs_no_delete() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- A job is part of the record of a delivery. It goes only with its delivery or its shop: a cascade runs nested (trigger depth 2 or more), a direct delete is depth 1.
  if pg_trigger_depth() = 1 then
    raise exception 'jobs are not deleted' using errcode = 'CD164';
  end if;
  return old;
end
$$;
revoke all on function private.delivery_jobs_no_delete() from public;
create trigger delivery_jobs_no_delete before delete on public.delivery_jobs for each row execute function private.delivery_jobs_no_delete();

-- booking_attempts: opening, frozen fields, the move table of recovery.ts, the facts each state needs, the timestamps, and the count on the job.
create function private.booking_attempts_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_job record;
  v_ok boolean;
begin
  perform private.courier_booking_system_only();
  if tg_op = 'INSERT' then
    select j.status, j.courier_key, j.attempts_made, j.max_attempts into v_job from public.delivery_jobs j where j.shop_id = new.shop_id and j.id = new.job_id for update;
    if not found or v_job.status <> 'booking' then
      raise exception 'an attempt starts only while the job is being booked' using errcode = 'CD165';
    end if;
    if new.courier_key <> v_job.courier_key then
      raise exception 'the attempt is for the courier of the job' using errcode = 'CD165';
    end if;
    if new.status <> 'pending' or new.provider_booking_id is not null or new.error_code is not null or new.sent_at is not null or new.finished_at is not null then
      raise exception 'an attempt starts pending and empty' using errcode = 'CD165';
    end if;
    if new.attempt_no <> v_job.attempts_made + 1 or new.attempt_no > v_job.max_attempts + 5 then
      raise exception 'attempt numbers follow the job count' using errcode = 'CD165';
    end if;
    update public.delivery_jobs set attempts_made = new.attempt_no where shop_id = new.shop_id and id = new.job_id;
    return new;
  end if;
  if new.id is distinct from old.id or new.shop_id is distinct from old.shop_id or new.job_id is distinct from old.job_id or new.attempt_no is distinct from old.attempt_no
     or new.courier_key is distinct from old.courier_key or new.our_reference is distinct from old.our_reference or new.created_at is distinct from old.created_at then
    raise exception 'attempt identity is frozen' using errcode = 'CD162';
  end if;
  if new.status is distinct from old.status then
    v_ok := case old.status
      when 'pending' then new.status in ('sent', 'failed')
      when 'sent' then new.status in ('confirmed', 'failed', 'uncertain')
      when 'uncertain' then new.status in ('reconciled_found', 'reconciled_not_found')
      else false end;
    if not v_ok then
      raise exception 'attempt move % to % is not allowed', old.status, new.status using errcode = 'CD163';
    end if;
    if new.status = 'sent' then
      new.sent_at := now();
    end if;
    if new.status in ('confirmed', 'failed', 'reconciled_found', 'reconciled_not_found') then
      new.finished_at := now();
    end if;
  elsif new.provider_booking_id is distinct from old.provider_booking_id or new.error_code is distinct from old.error_code or new.sent_at is distinct from old.sent_at or new.finished_at is distinct from old.finished_at then
    -- Facts are written together with a move, never alone (a settled attempt is final).
    raise exception 'an attempt changes only with a move' using errcode = 'CD165';
  end if;
  if old.provider_booking_id is not null and new.provider_booking_id is distinct from old.provider_booking_id then
    raise exception 'a booking id is never replaced' using errcode = 'CD165';
  end if;
  return new;
end
$$;
revoke all on function private.booking_attempts_guard() from public;
create trigger booking_attempts_guard before insert or update on public.booking_attempts for each row execute function private.booking_attempts_guard();
create function private.booking_attempts_no_delete() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() = 1 then
    raise exception 'attempts are not deleted' using errcode = 'CD165';
  end if;
  return old;
end
$$;
revoke all on function private.booking_attempts_no_delete() from public;
create trigger booking_attempts_no_delete before delete on public.booking_attempts for each row execute function private.booking_attempts_no_delete();

-- tracking_events: system inserts only; no update, delete or truncate; the event may map only to a status that fits a courier delivery.
create function private.tracking_events_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.courier_booking_system_only();
    if not exists (select 1 from public.delivery_jobs j where j.shop_id = new.shop_id and j.id = new.job_id and j.courier_key = new.courier_key) then
      raise exception 'the event is for the courier of the job' using errcode = 'CD164';
    end if;
    return new;
  end if;
  raise exception 'tracking events are append only' using errcode = 'CD160';
end
$$;
revoke all on function private.tracking_events_guard() from public;
create trigger tracking_events_insert before insert on public.tracking_events for each row execute function private.tracking_events_guard();
create trigger tracking_events_no_update before update on public.tracking_events for each row execute function private.tracking_events_guard();
create trigger tracking_events_no_truncate before truncate on public.tracking_events for each statement execute function private.tracking_events_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.delivery_jobs enable row level security;
alter table public.booking_attempts enable row level security;
alter table public.tracking_events enable row level security;
revoke all on public.delivery_jobs, public.booking_attempts, public.tracking_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The worker writes (inside the shop of the job); the API only reads. A privacy export may read through `app.privacy_request`.
grant select on public.delivery_jobs, public.booking_attempts, public.tracking_events to app_api, app_worker;
grant insert on public.delivery_jobs, public.booking_attempts, public.tracking_events to app_worker;
grant update (status, hold_reason, booking_ref, tracking_number, attempts_made) on public.delivery_jobs to app_worker;
grant update (status, provider_booking_id, error_code, note) on public.booking_attempts to app_worker;

create policy delivery_jobs_api_read on public.delivery_jobs for select to app_api
  using (shop_id = private.current_shop_id() and ('delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])) or current_setting('app.privacy_request', true) = 'on'));
create policy booking_attempts_api_read on public.booking_attempts for select to app_api
  using (shop_id = private.current_shop_id() and 'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy tracking_events_api_read on public.tracking_events for select to app_api
  using (shop_id = private.current_shop_id() and 'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));

create policy delivery_jobs_worker_read on public.delivery_jobs for select to app_worker using (shop_id = private.current_shop_id());
create policy delivery_jobs_worker_insert on public.delivery_jobs for insert to app_worker with check (shop_id = private.current_shop_id());
create policy delivery_jobs_worker_update on public.delivery_jobs for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy booking_attempts_worker_read on public.booking_attempts for select to app_worker using (shop_id = private.current_shop_id());
create policy booking_attempts_worker_insert on public.booking_attempts for insert to app_worker with check (shop_id = private.current_shop_id());
create policy booking_attempts_worker_update on public.booking_attempts for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy tracking_events_worker_read on public.tracking_events for select to app_worker using (shop_id = private.current_shop_id());
create policy tracking_events_worker_insert on public.tracking_events for insert to app_worker with check (shop_id = private.current_shop_id());
