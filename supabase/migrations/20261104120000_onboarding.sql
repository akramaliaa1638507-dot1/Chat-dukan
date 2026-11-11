-- Phase 10, migration 8: onboarding wizard (brief 3.8, docs/02 sections 19 and 21).
-- Forward-only. Written without a database: NOT run against a real database yet.
--
--   1. public.shop_onboarding   the answers of the wizard, one row per shop, frozen once the wizard is completed
--   2. private.complete_onboarding  the one controlled way a shop leaves status 'onboarding'
--   3. private.request_keys     idempotency keys for creating a shop (brief item 23: double tap must not make two shops)
-- Until Settings (phase 11) creates shop_settings, the answers stay here; phase 11 copies them to their real homes.
-- Completion also writes what already has a home: retention (shop_privacy_settings, phase 9) and the acceptance of the
-- terms and the privacy notice (consent_records, phase 9).

-- ---------------------------------------------------------------- 1. shop_onboarding

create table public.shop_onboarding (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  -- One key per step (see shared/src/onboarding). Choices only: no names, numbers or account details are collected.
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 16384),
  completed_at timestamptz,
  completed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shop_onboarding_completed_together check ((completed_at is null) = (completed_by is null))
);
create trigger shop_onboarding_updated_at before update on public.shop_onboarding
  for each row execute function private.set_updated_at();
-- Answers are a human decision (same rule as AI settings and retention).
create trigger shop_onboarding_human_only before insert or update on public.shop_onboarding
  for each row execute function private.require_human_actor();

-- A completed wizard is history. Settings (phase 11) is where answers change afterwards.
create function private.shop_onboarding_frozen() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.completed_at is not null then
    raise exception 'a completed onboarding cannot be changed' using errcode = 'CD040';
  end if;
  return new;
end
$$;
create trigger shop_onboarding_frozen before update on public.shop_onboarding
  for each row execute function private.shop_onboarding_frozen();

alter table public.shop_onboarding enable row level security;
revoke all on public.shop_onboarding from public, anon, authenticated, app_api, app_worker;
-- No client access, no DELETE, no access for the job role (the wizard is a person's work).
grant select, insert on public.shop_onboarding to app_api;
grant update (answers, completed_at, completed_by) on public.shop_onboarding to app_api;
create policy shop_onboarding_api_all on public.shop_onboarding for all to app_api
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- 2. complete_onboarding

-- The only way a shop moves from 'onboarding' to 'active' (app_api has no UPDATE on shops). It checks, itself, that the
-- person of the transaction is an active member of THIS shop with settings.write, because the policy helper
-- private.has_permission reads the Supabase session, which the backend roles do not have. While the shop is still in
-- onboarding the wizard may also set its default language and currency (no orders can exist yet).
create function private.complete_onboarding(p_shop uuid, p_language text, p_currency text) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_shop is null or p_shop is distinct from private.current_shop_id() or private.current_user_id() is null then
    raise exception 'onboarding request does not match the request context' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.shop_id = p_shop and m.user_id = private.current_user_id() and m.status = 'active' and rp.permission_key = 'settings.write'
  ) then
    raise exception 'settings.write is required to finish onboarding' using errcode = '42501';
  end if;
  update public.shops
     set status = 'active', default_language = p_language, default_currency = p_currency
   where id = p_shop and status = 'onboarding';
  if not found then
    raise exception 'shop is not in onboarding' using errcode = 'CD040';
  end if;
end
$$;
revoke all on function private.complete_onboarding(uuid, text, text) from public;
grant execute on function private.complete_onboarding(uuid, text, text) to app_api;

-- ---------------------------------------------------------------- 3. request_keys

-- Brief item 23. The key comes from the client (one per form), lives with the person, and points to the shop that the first
-- request created. Rows are tiny; a cleanup job removes old ones when the job queue exists (phase 18).
create table private.request_keys (
  user_id uuid not null,
  key uuid not null,
  shop_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table private.request_keys enable row level security;
revoke all on private.request_keys from public, anon, authenticated, app_api, app_worker;
grant select, insert on private.request_keys to app_api;
create policy request_keys_api_own on private.request_keys for all to app_api
  using (user_id = private.current_user_id())
  with check (user_id = private.current_user_id());
