-- Phase 23-1: merchant notifications, database side.
--
-- 1. public.notifications: one row per thing the shop should hear about. It holds ids and a kind only, NEVER a customer's words or name: the
--    screen reads the conversation when it opens it. Rows are written by the worker (an outbox job), read by the API, and never changed
--    (append only). A row dies with its conversation (customer erasure) or with its shop. Kinds: message_received is the only one written
--    in 23-1; message_failed and template_status are allowed now so a later phase needs no new migration.
-- 2. public.notification_read_marks: one row per member, "everything up to this time is read". A notification is unread for a member when
--    it is newer than their mark (or newer than their membership, when they never pressed "mark all read").
-- 3. public.notification_preferences: one row per member and channel, on or off. A missing row means the default of the code
--    (shared/src/schemas/notifications.ts). Only in_app has an effect in 23-1; email and push are stored for 23-3.
-- Members only change their OWN mark and preferences: the backend takes the membership from the verified sign-in, never from the client.

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  kind text not null check (kind in ('message_received', 'message_failed', 'template_status')),
  conversation_id uuid,
  -- One key per cause (for example "message:<message id>"), so a repeated job writes one row.
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  created_at timestamptz not null default now(),
  constraint notifications_shop_id_id_key unique (shop_id, id),
  constraint notifications_dedupe_key unique (shop_id, dedupe_key),
  constraint notifications_conversation_fk foreign key (shop_id, conversation_id)
    references public.conversations (shop_id, id) on delete cascade
);
create index notifications_by_shop on public.notifications (shop_id, created_at desc, id);

alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated, app_api, app_worker;
grant select on public.notifications to app_api;
grant select, insert on public.notifications to app_worker;
create policy notifications_api_read on public.notifications for select to app_api
  using (shop_id = private.current_shop_id());
create policy notifications_worker_read on public.notifications for select to app_worker
  using (shop_id = private.current_shop_id());
create policy notifications_worker_insert on public.notifications for insert to app_worker
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- read marks
create table public.notification_read_marks (
  shop_id uuid not null references public.shops (id) on delete cascade,
  membership_id uuid not null,
  read_up_to timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (shop_id, membership_id),
  constraint notification_read_marks_member_fk foreign key (shop_id, membership_id)
    references public.memberships (shop_id, id) on delete cascade
);
create trigger notification_read_marks_updated_at before update on public.notification_read_marks
  for each row execute function private.set_updated_at();

alter table public.notification_read_marks enable row level security;
revoke all on public.notification_read_marks from public, anon, authenticated, app_api, app_worker;
grant select, insert, update on public.notification_read_marks to app_api;
create policy notification_read_marks_api_all on public.notification_read_marks for all to app_api
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- preferences
create table public.notification_preferences (
  shop_id uuid not null references public.shops (id) on delete cascade,
  membership_id uuid not null,
  channel text not null check (channel in ('in_app', 'email', 'push')),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (shop_id, membership_id, channel),
  constraint notification_preferences_member_fk foreign key (shop_id, membership_id)
    references public.memberships (shop_id, id) on delete cascade
);
create trigger notification_preferences_updated_at before update on public.notification_preferences
  for each row execute function private.set_updated_at();

alter table public.notification_preferences enable row level security;
revoke all on public.notification_preferences from public, anon, authenticated, app_api, app_worker;
grant select, insert, update on public.notification_preferences to app_api;
create policy notification_preferences_api_all on public.notification_preferences for all to app_api
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
