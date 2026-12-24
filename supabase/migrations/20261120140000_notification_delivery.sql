-- Phase 23-3: sending notifications outside the app (email through SendGrid, phone push through Expo).
--
-- 1. public.notification_endpoints: a member's phone push tokens (one row per token). The API writes them for the signed-in member only;
--    the worker may switch one off (`disabled_at`) when Expo says the device is gone. Email needs no row: the address is read from the
--    member's own login at the moment of sending (function 3).
-- 2. public.notification_deliveries: one row per notification, member and channel: what was done (sent, skipped, failed). It makes a repeated
--    job send nothing twice and lets the worker keep a quiet time between two emails or pushes to the same person. Worker only.
-- 3. private.notification_recipients(shop): the active members of the shop who may read conversations, with their email address and their
--    two switches (a missing switch means ON). It runs as the owner because it reads auth.users, and it answers ONLY for the shop of the
--    transaction (a call for another shop raises nothing and returns no rows). Only the worker may call it.

create table public.notification_endpoints (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  membership_id uuid not null,
  channel text not null check (channel in ('push')),
  token text not null check (char_length(token) between 10 and 300),
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_endpoints_shop_id_id_key unique (shop_id, id),
  constraint notification_endpoints_key unique (shop_id, membership_id, channel, token),
  constraint notification_endpoints_member_fk foreign key (shop_id, membership_id)
    references public.memberships (shop_id, id) on delete cascade
);
create index notification_endpoints_by_member on public.notification_endpoints (shop_id, membership_id) where disabled_at is null;
create trigger notification_endpoints_updated_at before update on public.notification_endpoints
  for each row execute function private.set_updated_at();

alter table public.notification_endpoints enable row level security;
revoke all on public.notification_endpoints from public, anon, authenticated, app_api, app_worker;
grant select, insert, update, delete on public.notification_endpoints to app_api;
-- The worker may read the tokens and switch one off; it cannot add, move or delete one (column grant on update).
grant select on public.notification_endpoints to app_worker;
grant update (disabled_at) on public.notification_endpoints to app_worker;
create policy notification_endpoints_api_all on public.notification_endpoints for all to app_api
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
create policy notification_endpoints_worker_read on public.notification_endpoints for select to app_worker
  using (shop_id = private.current_shop_id());
create policy notification_endpoints_worker_disable on public.notification_endpoints for update to app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- deliveries
create table public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  notification_id uuid not null,
  membership_id uuid not null,
  channel text not null check (channel in ('email', 'push')),
  status text not null check (status in ('sent', 'skipped', 'failed')),
  -- A short code (for example "cooldown", "rejected_400"); never an address, a token or a provider message.
  reason text check (reason is null or char_length(reason) <= 60),
  created_at timestamptz not null default now(),
  constraint notification_deliveries_once unique (notification_id, membership_id, channel),
  constraint notification_deliveries_notification_fk foreign key (shop_id, notification_id)
    references public.notifications (shop_id, id) on delete cascade,
  constraint notification_deliveries_member_fk foreign key (shop_id, membership_id)
    references public.memberships (shop_id, id) on delete cascade
);
create index notification_deliveries_recent on public.notification_deliveries (shop_id, membership_id, channel, created_at desc) where status = 'sent';

alter table public.notification_deliveries enable row level security;
revoke all on public.notification_deliveries from public, anon, authenticated, app_api, app_worker;
grant select, insert on public.notification_deliveries to app_worker;
create policy notification_deliveries_worker_read on public.notification_deliveries for select to app_worker
  using (shop_id = private.current_shop_id());
create policy notification_deliveries_worker_insert on public.notification_deliveries for insert to app_worker
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- recipients
create or replace function private.notification_recipients(p_shop_id uuid)
returns table (membership_id uuid, email text, email_enabled boolean, push_enabled boolean)
language sql stable security definer
set search_path = ''
as $$
  select m.id,
         u.email::text,
         coalesce((select p.enabled from public.notification_preferences p where p.shop_id = m.shop_id and p.membership_id = m.id and p.channel = 'email'), true),
         coalesce((select p.enabled from public.notification_preferences p where p.shop_id = m.shop_id and p.membership_id = m.id and p.channel = 'push'), true)
    from public.memberships m
    join auth.users u on u.id = m.user_id
   where m.shop_id = p_shop_id
     and p_shop_id = private.current_shop_id()
     and m.status = 'active'
     and exists (select 1 from public.role_permissions rp where rp.role_id = m.role_id and rp.permission_key = 'conversations.read')
$$;

revoke all on function private.notification_recipients(uuid) from public;
grant execute on function private.notification_recipients(uuid) to app_worker;
