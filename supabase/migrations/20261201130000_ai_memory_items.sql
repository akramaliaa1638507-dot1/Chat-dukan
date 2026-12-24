-- Phase 33B-3c: the MEMORY of the merchant assistant (migration 35). Forward-only. Written without a database: NOT run yet.
-- Only the table, its rules and its rights. The API is in backend/src/modules/ai/memory. Nothing in the AI runtime reads this table yet
-- (the context provider does not use it): a screen and the use in the shop context come in a later step.
--
-- ai_memory_items: one short business fact the merchant told the assistant to remember (docs/05 section 10).
--   * SHOP scope only (`scope_type = 'shop'`); platform memory does not exist yet.
--   * Written by a HUMAN only: a member with `ai.manage`, through the API (actor `user`). The agent cannot write here. A later phase (33C) may
--     add the source `proposal` for an approved proposal; this migration allows only `human`.
--   * `kind`: merchant_preference, business_fact, operating_note. `content`: one short text, 3 to 500 characters.
--   * What memory must not hold: customer personal data, message text, payment details, credentials. The API checks the text first (shared
--     `checkMemoryText`); the three check constraints below repeat the SAME three rules as a last net (an email, a run of 9 or more digits
--     once spaces and separators are removed, a 32 character token). This is a safety net, not a guarantee.
--   * It expires: `expires_at` is 12 months after creation by default and can be renewed. An expired item is shown as expired and is no longer
--     to be used. It is HARD deleted by the merchant, and by the API when the merchant adds an item (older than 90 days after expiry).
--   * At most 100 items that have not expired per shop (guard).
--   * Hard delete, no soft-delete column: removed means gone. The audit row keeps only the kind and the length, never the text.
-- Only `kind`, `content` and `expires_at` can be changed; identity (shop, author, source, creation time) never changes.

create table public.ai_memory_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  scope_type text not null default 'shop' check (scope_type = 'shop'),
  kind text not null check (kind in ('merchant_preference', 'business_fact', 'operating_note')),
  content text not null check (char_length(content) between 3 and 500),
  source text not null default 'human' check (source = 'human'),
  created_by uuid not null references public.profiles (user_id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '12 months'),
  constraint ai_memory_items_expires_after_creation check (expires_at > created_at),
  constraint ai_memory_items_no_email check (content !~ '[^[:space:]@]+@[^[:space:]@]+\.[A-Za-z]{2,}'),
  constraint ai_memory_items_no_long_number check (regexp_replace(content, '[-. ()+]', '', 'g') !~ '[0-9٠-٩۰-۹]{9,}'),
  constraint ai_memory_items_no_secret check (content !~ '[A-Za-z0-9_-]{32,}')
);
create index ai_memory_items_shop on public.ai_memory_items (shop_id, created_at desc);
-- The same text twice in one shop is one item (a repeated add is answered, not stored twice).
create unique index ai_memory_items_one_text on public.ai_memory_items (shop_id, md5(content));

-- ---------------------------------------------------------------- guard

-- An item is added by the signed-in person, an ACTIVE member of the shop with `ai.manage`, and only while the shop has fewer than 100 items
-- that have not expired. The count is taken under a lock on the shop's memory, so two adds at the same moment cannot both pass at 99.
create function private.ai_memory_items_insert_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_perms text[];
  v_live int;
begin
  if private.current_actor_type() <> 'user' or private.current_user_id() is distinct from new.created_by then
    raise exception 'a memory item is written by a person, as themselves' using errcode = 'CD030';
  end if;
  v_perms := private.member_permissions(new.shop_id, new.created_by);
  if v_perms is null or not ('ai.manage' = any (v_perms)) then
    raise exception 'only an active member with ai.manage may write memory' using errcode = 'CD033';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_memory_items:' || new.shop_id::text, 0));
  select count(*) into v_live from public.ai_memory_items m where m.shop_id = new.shop_id and m.expires_at > now();
  if v_live >= 100 then
    raise exception 'the shop already has 100 memory items' using errcode = 'CD036';
  end if;
  return new;
end
$$;
create trigger ai_memory_items_insert_guard before insert on public.ai_memory_items
  for each row execute function private.ai_memory_items_insert_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.ai_memory_items enable row level security;

revoke all on public.ai_memory_items from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The API: read, add, change three columns, delete. The worker: read only (for the context of a later step). Nobody else.
grant select, insert, delete on public.ai_memory_items to app_api;
grant update (kind, content, expires_at) on public.ai_memory_items to app_api;
grant select on public.ai_memory_items to app_worker;

create policy ai_memory_items_api_read on public.ai_memory_items for select to app_api
  using (shop_id = private.current_shop_id());
create policy ai_memory_items_api_add on public.ai_memory_items for insert to app_api
  with check (shop_id = private.current_shop_id() and created_by = private.current_user_id());
create policy ai_memory_items_api_change on public.ai_memory_items for update to app_api
  using (shop_id = private.current_shop_id() and 'ai.manage' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])))
  with check (shop_id = private.current_shop_id());
create policy ai_memory_items_api_delete on public.ai_memory_items for delete to app_api
  using (shop_id = private.current_shop_id() and 'ai.manage' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy ai_memory_items_worker_read on public.ai_memory_items for select to app_worker
  using (shop_id = private.current_shop_id());
