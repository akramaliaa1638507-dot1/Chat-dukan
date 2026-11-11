-- Phase 18, migration 16: transactional outbox, dead-letter list and replay, queue statistics, maintenance helpers (docs/01 section 30,
-- docs/02 sections 6 and 36). Forward-only. Written without a database: NOT applied, NOT run (owner testing policy).
--
-- What is here:
--   1. private.outbox_events              the transactional outbox: written in the SAME transaction as the business change
--   2. private.enqueue_outbox_event       the only way a row gets in; refuses any shop except the shop of the transaction
--   3. private.claim_outbox_events        the worker's claim: per shop cap, one run per thread, fair between shops, lease
--      private.complete_outbox_event, private.fail_outbox_event, private.purge_outbox_events
--   4. private.list_dead_letters, private.replay_dead_letter, private.queue_stats
--                                         the dead-letter list (outbox and webhook inbox), the deliberate replay, numbers for alerts
--   5. private.shops_with_due_reservations, private.purge_request_keys
--                                         two narrow helpers for the scheduled jobs (seventh and eighth deliberate cross-shop reads)
--   6. schema pgboss                      the home of the pg-boss tables; pg-boss creates its own tables there when the worker starts
--
-- Who owns the retries: for outbox rows and webhook events the ROW owns attempts, backoff and "dead" (one owner, so attempts never
-- multiply: 8 row attempts times several queue attempts would be 24 or more). pg-boss runs each dispatched row once.
-- Job data (and the outbox payload) carries ids and small flags only, never message text or contact details: a handler loads what it
-- needs by id inside its own shop transaction (docs/02 section 36).

-- ================================================================ 1. private.outbox_events

create table private.outbox_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  -- Makes writing the same business event twice harmless (a retried request writes one row).
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  -- Dotted lower case words, for example agent.run or order.accepted. A handler is registered per event type.
  event_type text not null check (char_length(event_type) <= 64 and event_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$'),
  aggregate_type text check (aggregate_type is null or aggregate_type ~ '^[a-z][a-z0-9_]{1,40}$'),
  aggregate_id uuid,
  -- Rows with the same thread key of one shop never run at the same time (two AI turns for one customer, docs/02 section 6).
  thread_key text check (thread_key is null or char_length(thread_key) between 1 and 100),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 4096),
  status text not null default 'pending' check (status in ('pending', 'processing', 'processed', 'failed', 'dead')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  constraint outbox_events_idempotency_key unique (shop_id, idempotency_key),
  constraint outbox_events_lease_matches_status check ((status = 'processing') = (locked_until is not null))
);

-- The claim looks at due rows shop by shop, and at what is running right now.
create index outbox_events_due_idx on private.outbox_events (shop_id, available_at, id) where status in ('pending', 'failed');
create index outbox_events_due_any_idx on private.outbox_events (available_at) where status in ('pending', 'failed');
create index outbox_events_lease_idx on private.outbox_events (locked_until) where status = 'processing';
create index outbox_events_busy_idx on private.outbox_events (shop_id) where status = 'processing';
create index outbox_events_thread_idx on private.outbox_events (shop_id, thread_key) where status = 'processing' and thread_key is not null;
create index outbox_events_purge_idx on private.outbox_events (processed_at) where status = 'processed';
create index outbox_events_dead_idx on private.outbox_events (created_at) where status = 'dead';

alter table private.outbox_events enable row level security;

-- Backend roles may READ the rows of the shop of their transaction. Every change goes through the functions below.
revoke all on private.outbox_events from public, anon, authenticated, app_api, app_worker;
grant select on private.outbox_events to app_api, app_worker;

create policy outbox_events_api_read on private.outbox_events for select to app_api
  using (shop_id = private.current_shop_id());
create policy outbox_events_worker_read on private.outbox_events for select to app_worker
  using (shop_id = private.current_shop_id());

-- ================================================================ 2. private.enqueue_outbox_event

-- Called by business code INSIDE its own transaction (the API or a job), so the event exists if and only if the change committed.
-- The shop is not a free choice: it must be the shop the transaction was opened for (docs/01 section 13).
create function private.enqueue_outbox_event(
  p_shop uuid,
  p_event_type text,
  p_idempotency_key text,
  p_aggregate_type text default null,
  p_aggregate_id uuid default null,
  p_thread_key text default null,
  p_payload jsonb default '{}'::jsonb,
  p_available_at timestamptz default null
) returns table (event_id uuid, inserted boolean)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_shop is null or p_shop is distinct from private.current_shop_id() then
    raise exception 'an outbox event is written for the shop of the transaction only' using errcode = '42501';
  end if;

  insert into private.outbox_events (shop_id, idempotency_key, event_type, aggregate_type, aggregate_id, thread_key, payload, available_at)
  values (p_shop, p_idempotency_key, p_event_type, p_aggregate_type, p_aggregate_id, p_thread_key, coalesce(p_payload, '{}'::jsonb), coalesce(p_available_at, now()))
  on conflict on constraint outbox_events_idempotency_key do nothing
  returning id into v_id;

  if v_id is not null then
    return query select v_id, true;
  else
    return query select o.id, false from private.outbox_events o where o.shop_id = p_shop and o.idempotency_key = p_idempotency_key;
  end if;
end
$$;

-- ================================================================ 3. the claim and the state machine (worker)

-- Leases due rows for the dispatcher. Rules, all inside one statement:
--   * at most p_per_shop rows of one shop are running at once (running = leased and the lease has not run out), so a noisy shop
--     cannot take every worker slot;
--   * rows are taken round robin across shops: first the oldest due row of every shop, then the second oldest, and so on;
--   * a row with a thread key waits while another row of the same shop and thread runs, and two rows of one thread are never
--     claimed in the same call (the older one goes first);
--   * event types in p_exclude_types are left alone (the emergency AI switch: rows stay pending, nothing is lost);
--   * a lease that ran out counts as an attempt, so a row that keeps killing its worker ends up dead.
-- Claims are serialized by an advisory lock: the caps count rows that another claimer could be taking at the same moment.
create function private.claim_outbox_events(
  p_limit integer default 20,
  p_per_shop integer default 3,
  p_lease_seconds integer default 900,
  p_max_attempts integer default 8,
  p_exclude_types text[] default '{}'
) returns table (event_id uuid, shop_id uuid, event_type text, thread_key text, attempts integer)
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 200
     or p_per_shop is null or p_per_shop < 1 or p_per_shop > 50
     or p_lease_seconds is null or p_lease_seconds < 5 or p_lease_seconds > 3600
     or p_max_attempts is null or p_max_attempts < 1 or p_max_attempts > 50 then
    raise exception 'claim limits out of range' using errcode = '22023';
  end if;
  p_exclude_types := coalesce(p_exclude_types, '{}');

  perform pg_advisory_xact_lock(hashtextextended('private.claim_outbox_events', 0));

  update private.outbox_events e
  set status = 'dead', locked_until = null, last_error = 'lease expired too many times'
  where e.status = 'processing' and e.locked_until < now() and e.attempts >= p_max_attempts;

  return query
  with due_shops as (
    select distinct o.shop_id
    from private.outbox_events o
    where o.attempts < p_max_attempts
      and o.event_type <> all (p_exclude_types)
      and ((o.status in ('pending', 'failed') and o.available_at <= now()) or (o.status = 'processing' and o.locked_until < now()))
    limit 500
  ),
  busy as (
    select o.shop_id, count(*)::integer as n
    from private.outbox_events o
    where o.status = 'processing' and o.locked_until >= now() and o.shop_id in (select ds.shop_id from due_shops ds)
    group by o.shop_id
  ),
  busy_threads as (
    select o.shop_id, o.thread_key
    from private.outbox_events o
    where o.status = 'processing' and o.locked_until >= now() and o.thread_key is not null
      and o.shop_id in (select ds.shop_id from due_shops ds)
  ),
  cand as (
    select l.id, l.shop_id, l.thread_key, l.available_at
    from due_shops ds
    cross join lateral (
      select o.id, o.shop_id, o.thread_key, o.available_at
      from private.outbox_events o
      where o.shop_id = ds.shop_id
        and o.attempts < p_max_attempts
        and o.event_type <> all (p_exclude_types)
        and ((o.status in ('pending', 'failed') and o.available_at <= now()) or (o.status = 'processing' and o.locked_until < now()))
      order by o.available_at, o.id
      limit p_per_shop * 4
      for update skip locked
    ) l
  ),
  free_threads as (
    select c.id, c.shop_id, c.thread_key, c.available_at,
           row_number() over (partition by c.shop_id, c.thread_key order by c.available_at, c.id) as thread_rn
    from cand c
    where c.thread_key is null
       or not exists (select 1 from busy_threads bt where bt.shop_id = c.shop_id and bt.thread_key = c.thread_key)
  ),
  per_shop as (
    select f.id, f.shop_id, f.available_at,
           row_number() over (partition by f.shop_id order by f.available_at, f.id) as shop_rn
    from free_threads f
    where f.thread_key is null or f.thread_rn = 1
  ),
  picked as (
    select p.id
    from per_shop p
    where p.shop_rn <= greatest(p_per_shop - coalesce((select b.n from busy b where b.shop_id = p.shop_id), 0), 0)
    order by p.shop_rn, p.available_at, p.id
    limit p_limit
  )
  update private.outbox_events e
  set status = 'processing',
      locked_until = now() + make_interval(secs => p_lease_seconds),
      attempts = e.attempts + 1
  from picked
  where e.id = picked.id
  returning e.id, e.shop_id, e.event_type, e.thread_key, e.attempts;
end
$$;

-- Finishing is allowed only inside a transaction of the row's own shop, and only for a row that is still leased.
create function private.complete_outbox_event(p_id uuid) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  update private.outbox_events
  set status = 'processed', processed_at = now(), locked_until = null, last_error = null
  where id = p_id and shop_id = private.current_shop_id() and status = 'processing';
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$$;

-- Returns 'failed' (will be tried again), 'dead' (given up) or 'ignored' (not leased, or another shop: nothing changed).
create function private.fail_outbox_event(
  p_id uuid, p_error text, p_retry_after_seconds integer, p_permanent boolean default false, p_max_attempts integer default 8
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_attempts integer;
  v_status text;
begin
  if p_retry_after_seconds is null or p_retry_after_seconds < 0 or p_retry_after_seconds > 86400 or p_max_attempts is null or p_max_attempts < 1 then
    raise exception 'fail limits out of range' using errcode = '22023';
  end if;
  select o.attempts into v_attempts
  from private.outbox_events o
  where o.id = p_id and o.shop_id = private.current_shop_id() and o.status = 'processing'
  for update;
  if not found then
    return 'ignored';
  end if;
  v_status := case when p_permanent or v_attempts >= p_max_attempts then 'dead' else 'failed' end;
  update private.outbox_events
  set status = v_status,
      locked_until = null,
      available_at = now() + make_interval(secs => p_retry_after_seconds),
      last_error = left(coalesce(p_error, 'failed'), 500)
  where id = p_id;
  return v_status;
end
$$;

-- Finished rows are deleted 30 days after they were processed (docs/01 section 5). Dead rows stay until someone replays or removes them.
create function private.purge_outbox_events(p_older_than_days integer default 30) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if p_older_than_days is null or p_older_than_days < 7 then
    raise exception 'retention below 7 days is refused' using errcode = '22023';
  end if;
  delete from private.outbox_events
  where status = 'processed' and processed_at < now() - make_interval(days => p_older_than_days);
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

-- ================================================================ 4. dead letters, replay, statistics

-- One list for everything that gave up: outbox rows and webhook events. Ids, kinds, counts and the short error only; never a payload.
create function private.list_dead_letters(p_limit integer default 50, p_before timestamptz default null)
returns table (source text, id uuid, shop_id uuid, kind text, attempts integer, last_error text, created_at timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select d.source, d.id, d.shop_id, d.kind, d.attempts, d.last_error, d.created_at
  from (
    select 'outbox'::text as source, o.id, o.shop_id, o.event_type as kind, o.attempts, o.last_error, o.created_at
    from private.outbox_events o
    where o.status = 'dead'
    union all
    select 'webhook'::text, w.id, w.shop_id, w.provider_key || ':' || w.event_type, w.attempts, w.last_error, w.received_at
    from private.webhook_events w
    where w.status = 'dead' and w.shop_id is not null
  ) d
  where p_before is null or d.created_at < p_before
  order by d.created_at desc, d.id
  limit least(greatest(coalesce(p_limit, 1), 1), 200)
$$;

-- Replay is a deliberate action by a person with the right (the admin phases call it and write the audit row). The row starts again
-- with zero attempts. A webhook event whose payload was already blanked cannot be replayed: there is nothing left to process.
create function private.replay_dead_letter(p_source text, p_id uuid) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if p_source = 'outbox' then
    update private.outbox_events
    set status = 'pending', attempts = 0, available_at = now(), locked_until = null, last_error = null
    where id = p_id and status = 'dead';
  elsif p_source = 'webhook' then
    update private.webhook_events
    set status = 'accepted', attempts = 0, next_attempt_at = now(), locked_until = null, last_error = null
    where id = p_id and status = 'dead' and payload_purged_at is null;
  else
    raise exception 'unknown dead letter source' using errcode = '22023';
  end if;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$$;

-- Numbers for the alerts of docs/03 section 9 (any dead letter, oldest waiting item). Counts only. Processed rows are not listed.
create function private.queue_stats() returns table (source text, status text, n bigint, oldest_age_seconds integer)
language sql stable security definer
set search_path = ''
as $$
  select 'outbox'::text, o.status, count(*)::bigint,
         greatest(0, extract(epoch from now() - min(case when o.status in ('pending', 'failed') then o.available_at else o.created_at end)))::integer
  from private.outbox_events o
  where o.status <> 'processed'
  group by o.status
  union all
  select 'webhook'::text, w.status, count(*)::bigint,
         greatest(0, extract(epoch from now() - min(case when w.status in ('accepted', 'failed') then w.next_attempt_at else w.received_at end)))::integer
  from private.webhook_events w
  where w.shop_id is not null and w.status <> 'processed'
  group by w.status
$$;

-- ================================================================ 5. helpers for the scheduled jobs

-- Which shops have a stock hold whose timer ran out? Shop ids only. The job then works shop by shop, each in its own transaction.
create function private.shops_with_due_reservations(p_limit integer default 200) returns table (shop_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select distinct r.shop_id
  from public.stock_reservations r
  where r.status = 'active' and r.expires_at is not null and r.expires_at <= now()
  limit least(greatest(coalesce(p_limit, 1), 1), 500)
$$;

-- Idempotency keys for creating a shop are tiny but must not pile up forever (brief item 87). A key older than the period no longer
-- protects a double tap, which is fine: a double tap happens within seconds.
create function private.purge_request_keys(p_older_than_days integer default 7) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if p_older_than_days is null or p_older_than_days < 1 then
    raise exception 'retention below 1 day is refused' using errcode = '22023';
  end if;
  delete from private.request_keys where created_at < now() - make_interval(days => p_older_than_days);
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

-- ================================================================ grants

revoke all on function private.enqueue_outbox_event(uuid, text, text, text, uuid, text, jsonb, timestamptz) from public;
revoke all on function private.claim_outbox_events(integer, integer, integer, integer, text[]) from public;
revoke all on function private.complete_outbox_event(uuid) from public;
revoke all on function private.fail_outbox_event(uuid, text, integer, boolean, integer) from public;
revoke all on function private.purge_outbox_events(integer) from public;
revoke all on function private.list_dead_letters(integer, timestamptz) from public;
revoke all on function private.replay_dead_letter(text, uuid) from public;
revoke all on function private.queue_stats() from public;
revoke all on function private.shops_with_due_reservations(integer) from public;
revoke all on function private.purge_request_keys(integer) from public;

-- Business code in the API and in jobs writes events.
grant execute on function private.enqueue_outbox_event(uuid, text, text, text, uuid, text, jsonb, timestamptz) to app_api, app_worker;
-- Only the worker claims, finishes, lists, replays and cleans up. The admin phases decide how a signed-in staff member reaches the
-- list and the replay (they must not hand these functions to the shop-scoped API role).
grant execute on function private.claim_outbox_events(integer, integer, integer, integer, text[]) to app_worker;
grant execute on function private.complete_outbox_event(uuid) to app_worker;
grant execute on function private.fail_outbox_event(uuid, text, integer, boolean, integer) to app_worker;
grant execute on function private.purge_outbox_events(integer) to app_worker;
grant execute on function private.list_dead_letters(integer, timestamptz) to app_worker;
grant execute on function private.replay_dead_letter(text, uuid) to app_worker;
grant execute on function private.queue_stats() to app_worker;
grant execute on function private.shops_with_due_reservations(integer) to app_worker;
grant execute on function private.purge_request_keys(integer) to app_worker;

-- ================================================================ 6. schema pgboss

-- pg-boss keeps its own tables here (attempts, schedules, archive). The worker role creates them on first start and owns them, so
-- nothing else has any right on the schema. The schema is not in the list of schemas the Supabase data API exposes (check that
-- list in the dashboard: it must stay public only). Job data never holds personal data (docs/02 section 36).
create schema if not exists pgboss;
revoke all on schema pgboss from public, anon, authenticated, app_api;
grant usage, create on schema pgboss to app_worker;
