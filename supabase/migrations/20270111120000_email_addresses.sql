-- Phase 205, migration 79: the inbound email address of a shop (local part only; the domain is configuration).
-- Forward-only. NOT run yet. Threads reuse channel_identities and conversations (channel_key 'email').
create table public.email_addresses (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  local_part text not null unique check (local_part ~ '^[a-z0-9][a-z0-9-]{2,62}$'
    and local_part !~ '^(postmaster|abuse|admin|support|security|mailer-daemon|no-?reply|billing)$'),
  created_at timestamptz not null default now()
);

alter table public.email_addresses enable row level security;
revoke all on public.email_addresses from public, anon, authenticated, app_api, app_worker;
grant select on public.email_addresses to app_api, app_worker;
grant insert on public.email_addresses to app_api;

create policy email_addresses_api_read on public.email_addresses for select to app_api using (shop_id = private.current_shop_id());
create policy email_addresses_worker_read on public.email_addresses for select to app_worker using (shop_id = private.current_shop_id());
create policy email_addresses_api_insert on public.email_addresses for insert to app_api with check (shop_id = private.current_shop_id());
-- An address is never changed or freed: a reused address would deliver one shop's mail to another.
-- The inbound lookup (before a shop is known) comes with the webhook phase.
