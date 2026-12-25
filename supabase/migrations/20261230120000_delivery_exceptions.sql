-- Phase 177 (old 40B part 1), migration 67: DELIVERY EXCEPTIONS. Forward-only. Written without a database: NOT run yet.
-- One row for each problem of a delivery that needs attention. Backend rules find them (modules/logistics-exceptions/rules.ts);
-- the Logistics Exception Agent of later phases reads them. Only the worker writes; a member with `delivery.assign` can read.
-- No name, address, phone or free text is stored.
create table public.delivery_exceptions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  delivery_id uuid not null,
  kind text not null check (kind in ('ambiguous_address', 'unusual_delay', 'repeated_failure', 'conflicting_tracking', 'complex_recovery')),
  status text not null default 'open' check (status in ('open', 'resolved')),
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint delivery_exceptions_delivery_fk foreign key (shop_id, delivery_id) references public.deliveries (shop_id, id) on delete cascade,
  constraint delivery_exceptions_resolved_time check ((status = 'resolved') = (resolved_at is not null))
);
create unique index delivery_exceptions_one_open on public.delivery_exceptions (shop_id, delivery_id, kind) where status = 'open';
create index delivery_exceptions_by_status on public.delivery_exceptions (shop_id, status, detected_at);

alter table public.delivery_exceptions enable row level security;
revoke all on public.delivery_exceptions from public, anon, authenticated;
grant select on public.delivery_exceptions to app_api, app_worker;
grant insert on public.delivery_exceptions to app_worker;
grant update (status, resolved_at) on public.delivery_exceptions to app_worker;

create policy delivery_exceptions_api_read on public.delivery_exceptions for select to app_api
  using (shop_id = private.current_shop_id() and 'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy delivery_exceptions_worker_read on public.delivery_exceptions for select to app_worker using (shop_id = private.current_shop_id());
create policy delivery_exceptions_worker_insert on public.delivery_exceptions for insert to app_worker with check (shop_id = private.current_shop_id());
create policy delivery_exceptions_worker_update on public.delivery_exceptions for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
