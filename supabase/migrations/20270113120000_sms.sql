-- Phase 213, migration 81: order SMS. Forward-only. NOT run yet.
-- approved_at is set by our team only (the shop name goes out under our sender name); the shop cannot write it.
create table public.sms_settings (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  enabled boolean not null default false,
  language text not null default 'ur' check (language in ('en', 'ur')),
  approved_at timestamptz
);
-- One row per order and event, claimed BEFORE sending, so nothing is sent (or paid for) twice. No phone number or text is kept.
create table public.sms_messages (
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  event text not null check (event in ('accepted', 'out_for_delivery', 'delivered', 'cancelled')),
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  segments integer not null check (segments between 1 and 10),
  created_at timestamptz not null default now(),
  primary key (shop_id, order_id, event),
  constraint sms_messages_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id) on delete cascade
);

alter table public.sms_settings enable row level security;
alter table public.sms_messages enable row level security;
revoke all on public.sms_settings, public.sms_messages from public, anon, authenticated, app_api, app_worker;
grant select on public.sms_settings, public.sms_messages to app_api, app_worker;
grant insert (shop_id, enabled, language), update (enabled, language) on public.sms_settings to app_api;
grant insert on public.sms_messages to app_worker;
grant update (status) on public.sms_messages to app_worker;

create policy sms_settings_read on public.sms_settings for select to app_api, app_worker using (shop_id = private.current_shop_id());
create policy sms_settings_insert on public.sms_settings for insert to app_api with check (shop_id = private.current_shop_id());
create policy sms_settings_update on public.sms_settings for update to app_api using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy sms_messages_read on public.sms_messages for select to app_api, app_worker using (shop_id = private.current_shop_id());
create policy sms_messages_insert on public.sms_messages for insert to app_worker with check (shop_id = private.current_shop_id());
create policy sms_messages_update on public.sms_messages for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
