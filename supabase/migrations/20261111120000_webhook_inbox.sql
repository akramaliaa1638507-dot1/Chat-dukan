-- Phase 17, migration 15: webhook inbox (docs/01 sections 5 and 29, docs/02 section 3 and 35).
-- Forward-only. Written without a database: NOT applied, NOT run (owner testing policy).
--
-- What is here:
--   1. private.webhook_events                the durable inbox: one row per accepted provider event, unique per (provider_key, dedupe_key)
--   2. private.resolve_integration_account   which connected shop account does a provider's account id belong to? (cross-shop read, narrow)
--   3. private.accept_webhook_event          the ONLY way a row gets in: verified events only, duplicates are harmless
--   4. private.claim_webhook_events, complete_webhook_event, fail_webhook_event
--                                            the processing state machine for the worker (phase 18 calls it; nothing calls it yet)
--   5. private.purge_webhook_payloads        blanks raw payloads after the retention period (docs/03 section 8: 90 days)
--
-- Why functions: a webhook has no signed-in person and, until it is resolved, no shop. The shop-scoped roles cannot see rows with a null
-- shop id, so the inbox is written and claimed through narrow definer functions (fourth and fifth deliberate cross-shop reads, brief item 77).
-- The signature was already checked by the backend on the RAW body; the database refuses a row that does not say so
-- (signature_verified must be true), so an unverified event can never be stored by mistake.

-- ================================================================ 1. private.webhook_events

create table private.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null check (provider_key ~ '^[a-z][a-z0-9_]{1,31}$'),
  -- The provider's own event id, or a hash. Unique per provider across ALL accounts. For a provider with a secret per account the
  -- backend puts the account id in front of the id; for one app secret the adapter must give an id that is unique across accounts (docs/02 section 35).
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  event_type text not null check (char_length(event_type) between 1 and 100),
  integration_account_id uuid,
  shop_id uuid,
  -- What the provider claimed (phone number id, shop domain). Kept for the review of unresolved events.
  external_account_id text check (external_account_id is null or char_length(external_account_id) between 1 and 200),
  -- Set by a later phase when processing links the event to a customer (phase 19 on). Lets a deletion request blank the payload.
  customer_id uuid,
  signature_verified boolean not null check (signature_verified),
  -- Hash of the exact bytes received. The raw body itself is NOT stored (docs/01 section 10 item 2: parsed JSON plus hash).
  body_sha256 text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  payload jsonb not null,
  payload_purged_at timestamptz,
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  status text not null default 'accepted' check (status in ('accepted', 'processing', 'processed', 'failed', 'dead')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  processed_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  constraint webhook_events_dedupe_key unique (provider_key, dedupe_key),
  -- An event belongs to a shop only through one of that shop's own integration accounts. Deleting the shop deletes its events.
  constraint webhook_events_account_fk foreign key (shop_id, integration_account_id)
    references public.integration_accounts (shop_id, id) on delete cascade,
  constraint webhook_events_resolved_both check ((shop_id is null) = (integration_account_id is null)),
  constraint webhook_events_purged_blank check (payload_purged_at is null or payload = '{}'::jsonb)
);

-- Work queue for the worker: only events that are resolved and due.
create index webhook_events_due_idx on private.webhook_events (next_attempt_at, received_at)
  where shop_id is not null and status in ('accepted', 'failed');
create index webhook_events_lease_idx on private.webhook_events (locked_until) where status = 'processing';
create index webhook_events_shop_idx on private.webhook_events (shop_id, received_at) where shop_id is not null;
create index webhook_events_unresolved_idx on private.webhook_events (provider_key, received_at) where shop_id is null;
create index webhook_events_purge_idx on private.webhook_events (received_at) where payload_purged_at is null;
create index webhook_events_customer_idx on private.webhook_events (shop_id, customer_id) where customer_id is not null;

alter table private.webhook_events enable row level security;

-- Backend roles see only rows of the shop of their transaction (unresolved rows have no shop and are invisible to them).
-- The API may blank a payload (a deletion request); the worker reads. Everything else goes through the functions below.
revoke all on private.webhook_events from public, anon, authenticated, app_api, app_worker;
grant select on private.webhook_events to app_api, app_worker;
grant update (payload, payload_purged_at) on private.webhook_events to app_api;

create policy webhook_events_api_read on private.webhook_events for select to app_api
  using (shop_id = private.current_shop_id());
create policy webhook_events_api_blank on private.webhook_events for update to app_api
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
create policy webhook_events_worker_read on private.webhook_events for select to app_worker
  using (shop_id = private.current_shop_id());

-- ================================================================ 2. private.resolve_integration_account

-- Up to TWO rows: the caller needs exactly one. Two shops may have connected the same provider account id (the unique key is per
-- shop); then the event must NOT be delivered to either (it would reach the wrong shop), so the backend stores it unresolved.
create function private.resolve_integration_account(p_provider text, p_external text)
returns table (integration_account_id uuid, shop_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select a.id, a.shop_id
  from public.integration_accounts a
  where a.provider_key = p_provider
    and a.external_account_id = p_external
    and a.status = 'connected'
  limit 2
$$;

revoke all on function private.resolve_integration_account(text, text) from public;
grant execute on function private.resolve_integration_account(text, text) to app_api;

-- ================================================================ 3. private.accept_webhook_event

create function private.accept_webhook_event(
  p_provider text,
  p_dedupe_key text,
  p_event_type text,
  p_account uuid,
  p_shop uuid,
  p_external_account text,
  p_body_sha256 text,
  p_payload jsonb,
  p_occurred_at timestamptz
) returns table (event_id uuid, inserted boolean)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if (p_account is null) <> (p_shop is null) then
    raise exception 'an event is resolved to a shop and an account together, or to neither' using errcode = '42501';
  end if;
  -- A resolved event must name an account of that shop for that provider that is still connected: a wrong pairing is refused here.
  if p_account is not null and not exists (
    select 1 from public.integration_accounts a
    where a.id = p_account and a.shop_id = p_shop and a.provider_key = p_provider and a.status = 'connected'
  ) then
    raise exception 'the integration account does not belong to this shop and provider' using errcode = '42501';
  end if;

  insert into private.webhook_events (
    provider_key, dedupe_key, event_type, integration_account_id, shop_id, external_account_id,
    signature_verified, body_sha256, payload, occurred_at
  ) values (
    p_provider, p_dedupe_key, p_event_type, p_account, p_shop, p_external_account,
    true, p_body_sha256, p_payload, p_occurred_at
  )
  on conflict on constraint webhook_events_dedupe_key do nothing
  returning id into v_id;

  if v_id is not null then
    return query select v_id, true;
  else
    return query select e.id, false from private.webhook_events e where e.provider_key = p_provider and e.dedupe_key = p_dedupe_key;
  end if;
end
$$;

revoke all on function private.accept_webhook_event(text, text, text, uuid, uuid, text, text, jsonb, timestamptz) from public;
grant execute on function private.accept_webhook_event(text, text, text, uuid, uuid, text, text, jsonb, timestamptz) to app_api;

-- ================================================================ 4. the processing state machine (worker)

-- Takes due, RESOLVED events and leases them. Several workers can run at once (SKIP LOCKED). A lease that ran out counts as an attempt,
-- so an event that keeps crashing its worker ends up dead instead of looping forever.
create function private.claim_webhook_events(p_limit integer default 20, p_lease_seconds integer default 120, p_max_attempts integer default 10)
returns table (event_id uuid, provider_key text, shop_id uuid, event_type text, attempts integer)
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 or p_lease_seconds is null or p_lease_seconds < 5 or p_lease_seconds > 3600
     or p_max_attempts is null or p_max_attempts < 1 or p_max_attempts > 50 then
    raise exception 'claim limits out of range' using errcode = '22023';
  end if;

  update private.webhook_events e
  set status = 'dead', locked_until = null, last_error = 'lease expired too many times'
  where e.status = 'processing' and e.locked_until < now() and e.attempts >= p_max_attempts;

  return query
  with due as (
    select w.id
    from private.webhook_events w
    where w.shop_id is not null
      and w.attempts < p_max_attempts
      and ((w.status in ('accepted', 'failed') and w.next_attempt_at <= now())
        or (w.status = 'processing' and w.locked_until < now()))
    order by w.next_attempt_at, w.received_at
    limit p_limit
    for update skip locked
  )
  update private.webhook_events e
  set status = 'processing',
      locked_until = now() + make_interval(secs => p_lease_seconds),
      attempts = e.attempts + 1
  from due
  where e.id = due.id
  returning e.id, e.provider_key, e.shop_id, e.event_type, e.attempts;
end
$$;

-- Only the caller that holds the lease finishes the event: the update names status = 'processing'.
create function private.complete_webhook_event(p_id uuid) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  update private.webhook_events
  set status = 'processed', processed_at = now(), locked_until = null, last_error = null
  where id = p_id and status = 'processing';
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$$;

-- Returns 'failed' (will be tried again), 'dead' (given up) or 'ignored' (the event was not leased: nothing changed).
create function private.fail_webhook_event(
  p_id uuid, p_error text, p_retry_after_seconds integer, p_permanent boolean default false, p_max_attempts integer default 10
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
  select attempts into v_attempts from private.webhook_events where id = p_id and status = 'processing' for update;
  if not found then
    return 'ignored';
  end if;
  v_status := case when p_permanent or v_attempts >= p_max_attempts then 'dead' else 'failed' end;
  update private.webhook_events
  set status = v_status,
      locked_until = null,
      next_attempt_at = now() + make_interval(secs => p_retry_after_seconds),
      last_error = left(coalesce(p_error, 'failed'), 500)
  where id = p_id;
  return v_status;
end
$$;

-- ================================================================ 5. private.purge_webhook_payloads

-- Raw payloads may hold personal data. After the retention period the payload is blanked and the row skeleton stays (docs/01 section 5).
-- Only finished events (processed or dead) are blanked; an event still waiting keeps its payload so it can be processed.
create function private.purge_webhook_payloads(p_older_than_days integer default 90) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if p_older_than_days is null or p_older_than_days < 7 then
    raise exception 'retention below 7 days is refused' using errcode = '22023';
  end if;
  update private.webhook_events
  set payload = '{}'::jsonb, payload_purged_at = now()
  where payload_purged_at is null
    and status in ('processed', 'dead')
    and coalesce(processed_at, received_at) < now() - make_interval(days => p_older_than_days);
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

revoke all on function private.claim_webhook_events(integer, integer, integer) from public;
revoke all on function private.complete_webhook_event(uuid) from public;
revoke all on function private.fail_webhook_event(uuid, text, integer, boolean, integer) from public;
revoke all on function private.purge_webhook_payloads(integer) from public;
grant execute on function private.claim_webhook_events(integer, integer, integer) to app_worker;
grant execute on function private.complete_webhook_event(uuid) to app_worker;
grant execute on function private.fail_webhook_event(uuid, text, integer, boolean, integer) to app_worker;
grant execute on function private.purge_webhook_payloads(integer) to app_worker;
