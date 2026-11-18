-- Phase 9, migration 7: privacy framework (docs/01 section 12, docs/03 section 8, docs/05 sections 8 and 10).
-- Forward-only. Written without a database: NOT run against a real database yet.
--
--   1. public.shop_privacy_settings  merchant retention choices (chat, media, AI memory)
--   2. public.consent_records        append-only consent history
--   3. public.data_requests          export and deletion requests (counts only, never personal content)
--   4. private.list_shop_ids         ids only, for the retention sweep (worker only)
-- Customers, messages, media and AI memory do not exist yet. This phase builds the frame that every later table must
-- declare itself in (backend/src/modules/privacy/data-map.ts): how it is exported, erased and expired.

-- ---------------------------------------------------------------- 1. shop_privacy_settings

-- docs/01 section 5 puts these in shop_settings, which does not exist yet (phase 11). They live here for now; phase 11
-- may merge them. A missing row means "the defaults below" (the backend never needs a row to exist).
create table public.shop_privacy_settings (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  -- Brief 3.8: chat 90 days, 6 months, 12 months (default), 24 months.
  retention_chat_days smallint not null default 365 check (retention_chat_days in (90, 180, 365, 730)),
  -- Voice and images: default 90 days. The other choices are an assumption (brief item 75).
  retention_media_days smallint not null default 90 check (retention_media_days in (30, 90, 180, 365)),
  -- docs/05 section 10: assistant memory expires after 12 months by default.
  ai_memory_days smallint not null default 365 check (ai_memory_days in (90, 180, 365, 730)),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger shop_privacy_settings_updated_at before update on public.shop_privacy_settings
  for each row execute function private.set_updated_at();
-- A retention choice is a human decision (same rule as AI settings, migration 6).
create trigger shop_privacy_settings_human_only before insert or update on public.shop_privacy_settings
  for each row execute function private.require_human_actor();

-- ---------------------------------------------------------------- 2. consent_records

create table public.consent_records (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops (id) on delete cascade,
  subject_type text not null check (subject_type in ('customer', 'member')),
  -- No foreign key to customers yet (phase 19 adds it). A member is a signed-in user of the shop.
  customer_id uuid,
  user_id uuid,
  purpose text not null check (purpose in ('messaging_opt_in', 'marketing', 'data_processing', 'terms', 'privacy_notice', 'ai_processing')),
  granted boolean not null,
  channel text check (channel is null or channel in ('whatsapp', 'sms', 'email', 'web', 'api', 'in_app')),
  -- Which version of the text the person saw, for example 'privacy-2026-11'.
  text_version text not null check (char_length(text_version) between 1 and 40),
  source text not null check (source in ('merchant_recorded', 'customer_action', 'system')),
  recorded_by uuid,
  created_at timestamptz not null default now(),
  constraint consent_subject_matches check (
    (subject_type = 'customer' and customer_id is not null and user_id is null)
    or (subject_type = 'member' and user_id is not null and customer_id is null)
  ),
  constraint consent_merchant_has_recorder check (source <> 'merchant_recorded' or recorded_by is not null)
);
-- The newest row per subject and purpose is the current state; history is never rewritten.
create index consent_records_subject_idx on public.consent_records (shop_id, subject_type, coalesce(customer_id, user_id), purpose, id desc);

create function private.consent_records_immutable() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'consent_records is append-only' using errcode = 'CD030';
end
$$;
-- UPDATE and TRUNCATE are refused for everyone. DELETE has no grant for any backend role; only the owner role can delete
-- (shop deletion cascades), which is the one way consent history ever disappears.
create trigger consent_records_no_update before update on public.consent_records
  for each row execute function private.consent_records_immutable();
create trigger consent_records_no_truncate before truncate on public.consent_records
  for each statement execute function private.consent_records_immutable();

-- ---------------------------------------------------------------- 3. data_requests

create table public.data_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  type text not null check (type in ('export', 'delete_customer')),
  subject_type text not null default 'customer' check (subject_type in ('customer')),
  customer_id uuid not null,
  status text not null default 'requested' check (status in ('requested', 'processing', 'completed', 'failed', 'cancelled')),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  failure_code text check (failure_code is null or char_length(failure_code) <= 80),
  -- Counts per handler only, for example {"messages": {"deleted": 12}}. NEVER personal content (exports are not stored).
  result jsonb not null default '{}'::jsonb check (jsonb_typeof(result) = 'object' and pg_column_size(result) <= 8192),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index data_requests_shop_idx on public.data_requests (shop_id, requested_at desc);
-- One open request per customer and kind at a time.
create unique index data_requests_open_key on public.data_requests (shop_id, type, customer_id) where status in ('requested', 'processing');

create function private.data_requests_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only a person or a background job may request or run an export or deletion. Never an AI actor, never "unknown".
  if private.current_actor_type() not in ('user', 'system') then
    raise exception 'only a person or a job may change data requests' using errcode = 'CD020';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'requested' then raise exception 'a data request starts as requested' using errcode = 'CD031'; end if;
    return new;
  end if;
  if new.shop_id <> old.shop_id or new.type <> old.type or new.customer_id <> old.customer_id
     or new.requested_by <> old.requested_by or new.requested_at <> old.requested_at then
    raise exception 'what a data request is about cannot change' using errcode = 'CD031';
  end if;
  if new.status is distinct from old.status and not (
    (old.status = 'requested' and new.status in ('processing', 'cancelled'))
    or (old.status = 'processing' and new.status in ('completed', 'failed'))
  ) then
    raise exception 'data request cannot go from % to %', old.status, new.status using errcode = 'CD031';
  end if;
  if new.status = 'processing' then new.started_at := now(); end if;
  if new.status in ('completed', 'failed', 'cancelled') then new.completed_at := now(); end if;
  return new;
end
$$;
create trigger data_requests_guard before insert or update on public.data_requests
  for each row execute function private.data_requests_guard();
create trigger data_requests_updated_at before update on public.data_requests
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- RLS and grants

alter table public.shop_privacy_settings enable row level security;
alter table public.consent_records enable row level security;
alter table public.data_requests enable row level security;

revoke all on public.shop_privacy_settings, public.consent_records, public.data_requests
  from public, anon, authenticated, app_api, app_worker;

-- No client (Supabase role) access: the API serves these to holders of privacy.manage. No DELETE anywhere.
grant select, insert on public.shop_privacy_settings to app_api;
grant update (retention_chat_days, retention_media_days, ai_memory_days, updated_by) on public.shop_privacy_settings to app_api;
grant select on public.shop_privacy_settings to app_worker;

grant select, insert on public.consent_records to app_api;
grant insert on public.consent_records to app_worker;

grant select, insert on public.data_requests to app_api;
grant update (status, failure_code, result) on public.data_requests to app_api;
grant select on public.data_requests to app_worker;
grant update (status, failure_code, result) on public.data_requests to app_worker;

create policy shop_privacy_settings_backend_all on public.shop_privacy_settings for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- Consent rows: this shop only. A merchant-recorded row must name the person recording it, and a member's own consent
-- can only be written by that member (nobody records "terms accepted" for someone else).
create policy consent_records_api_read on public.consent_records for select to app_api
  using (shop_id = private.current_shop_id());
create policy consent_records_backend_insert on public.consent_records for insert to app_api, app_worker
  with check (
    shop_id = private.current_shop_id()
    and ((source = 'merchant_recorded' and recorded_by = private.current_user_id())
         or (source in ('customer_action', 'system') and recorded_by is null))
    and (subject_type <> 'member' or user_id = private.current_user_id())
  );

create policy data_requests_backend_all on public.data_requests for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- 4. the retention sweep needs the list of shops

-- Same idea as private.list_stale_credentials (migration 5): the worker runs under a one-shop policy but the sweep must
-- visit every shop. This returns shop ids only (never a name, owner or setting), in id order, in pages. A deliberate
-- cross-shop read, worker only; the isolation suite must cover it.
create function private.list_shop_ids(p_after uuid, p_limit integer) returns table (shop_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select s.id
  from public.shops s
  where p_after is null or s.id > p_after
  order by s.id
  limit least(greatest(coalesce(p_limit, 1), 1), 500)
$$;

revoke all on function private.list_shop_ids(uuid, integer) from public;
grant execute on function private.list_shop_ids(uuid, integer) to app_worker;
