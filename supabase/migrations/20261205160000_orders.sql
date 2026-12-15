-- Phase 99 (old name 34 part 2), migration 45: the ORDER tables and the order state machine trigger. Forward-only. Written without a database: NOT run.
-- docs/01 section 8, docs/02 section 8; the rules as code are `shared/src/orders/states.ts` (phase 98). What it does:
--   1. orders, order_items, order_events (tenant tables, row level security, tenant-consistent foreign keys).
--   2. The state machine as a trigger (second line of defense behind the service): only the moves of the table are possible, a finished order never changes,
--      the AI never changes a status, a cancellation needs a reason, an approval needs a person with `orders.approve` and is recorded by the trigger itself,
--      money, address and customer snapshot are frozen once the order leaves `draft`, identity columns never change, every change adds 1 to `version`.
--   3. `order_events` is written ONLY by a trigger (append only; no backend role can insert, update or delete a row).
--   4. The privacy erase path: while `app.privacy_request` is `on`, the customer snapshot and the address of an order can be BLANKED (and nothing else
--      can change); orders stay for the 7 years of accounting law with their financial facts (docs/01 section 8).
-- NOT done here (later phases): the order creation transaction and numbers check (phase 100), who may do which move (service), the link from
-- stock_reservations.order_id (plain uuid until the creation phase), the 7 year purge, payments and deliveries.
-- Error codes: CD080 a new order is not a draft, CD081 events are append only, CD082 erasure may only blank, CD083 identity column, CD084 finished order,
-- CD085 version, CD086 frozen figures, CD087 the AI never changes a status, CD088 invalid transition, CD089 cancel reason missing, CD090 approval rule.

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_number bigint not null,
  customer_id uuid not null,
  conversation_id uuid,
  source_channel_key text check (source_channel_key is null or char_length(source_channel_key) between 1 and 40),
  status text not null default 'draft' check (status in ('draft', 'awaiting_confirmation', 'awaiting_approval', 'accepted', 'confirmed', 'fulfilling', 'completed', 'cancelled')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  delivery_fee_minor bigint not null default 0 check (delivery_fee_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor >= 0),
  delivery_fee_mode text check (delivery_fee_mode is null or char_length(delivery_fee_mode) between 1 and 40),
  payment_method_key text check (payment_method_key is null or char_length(payment_method_key) between 1 and 40),
  shipping_address jsonb not null default '{}'::jsonb check (jsonb_typeof(shipping_address) = 'object' and pg_column_size(shipping_address) <= 8192),
  customer_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(customer_snapshot) = 'object' and pg_column_size(customer_snapshot) <= 8192),
  placed_by_type text not null check (placed_by_type in ('ai', 'merchant', 'customer', 'import')),
  approved_by uuid references public.profiles (user_id),
  approved_at timestamptz,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) between 1 and 500),
  version integer not null default 1 check (version >= 1),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_total_adds_up check (total_minor = subtotal_minor - discount_minor + delivery_fee_minor + tax_minor),
  constraint orders_discount_within_subtotal check (discount_minor <= subtotal_minor),
  constraint orders_cancelled_has_reason check (status <> 'cancelled' or cancel_reason is not null),
  constraint orders_approved_pair check (approved_at is null or status in ('accepted', 'confirmed', 'fulfilling', 'completed', 'cancelled')),
  constraint orders_shop_id_id_key unique (shop_id, id),
  constraint orders_number_key unique (shop_id, order_number),
  constraint orders_idempotency_key unique (shop_id, idempotency_key),
  constraint orders_customer_fk foreign key (shop_id, customer_id) references public.customers (shop_id, id),
  constraint orders_conversation_fk foreign key (shop_id, conversation_id) references public.conversations (shop_id, id) on delete set null (conversation_id)
);
create index orders_by_status on public.orders (shop_id, status, created_at desc);
create index orders_by_customer on public.orders (shop_id, customer_id);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  -- A plain id: the variant may be removed later and the order keeps its snapshot (docs/01 section 8).
  variant_id uuid,
  product_name_snapshot text not null check (char_length(product_name_snapshot) between 1 and 200),
  variant_name_snapshot text check (variant_name_snapshot is null or char_length(variant_name_snapshot) <= 200),
  sku_snapshot text check (sku_snapshot is null or char_length(sku_snapshot) <= 80),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  quantity integer not null check (quantity > 0 and quantity <= 100000),
  line_total_minor bigint not null,
  attributes_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes_snapshot) = 'object' and pg_column_size(attributes_snapshot) <= 4096),
  created_at timestamptz not null default now(),
  constraint order_items_line_total check (line_total_minor = unit_price_minor * quantity),
  constraint order_items_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id) on delete cascade
);
create index order_items_by_order on public.order_items (shop_id, order_id);

create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  from_status text check (from_status is null or from_status in ('draft', 'awaiting_confirmation', 'awaiting_approval', 'accepted', 'confirmed', 'fulfilling', 'completed', 'cancelled')),
  to_status text not null check (to_status in ('draft', 'awaiting_confirmation', 'awaiting_approval', 'accepted', 'confirmed', 'fulfilling', 'completed', 'cancelled')),
  actor_type text not null check (actor_type in ('user', 'system', 'ai')),
  actor_id uuid,
  reason text check (reason is null or char_length(reason) <= 500),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 2048),
  created_at timestamptz not null default now(),
  constraint order_events_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id) on delete cascade
);
create index order_events_by_order on public.order_events (shop_id, order_id, created_at);

-- ---------------------------------------------------------------- the state machine trigger

create function private.orders_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Every move of docs/02 section 8 except the creation (which is the INSERT below). Compared with shared/src/orders/states.ts by a test.
  v_pairs constant text[] := array[
    'draft>awaiting_confirmation', 'draft>cancelled',
    'awaiting_confirmation>awaiting_approval', 'awaiting_confirmation>accepted', 'awaiting_confirmation>cancelled',
    'awaiting_approval>accepted', 'awaiting_approval>cancelled',
    'accepted>confirmed', 'accepted>cancelled',
    'confirmed>fulfilling', 'confirmed>cancelled',
    'fulfilling>completed', 'fulfilling>cancelled'
  ];
  v_actor text := private.current_actor_type();
  v_user uuid;
  v_perms text[];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.version <> 1 or new.approved_by is not null or new.approved_at is not null or new.cancel_reason is not null then
      raise exception 'a new order is a draft with no approval and no cancel reason' using errcode = 'CD080';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('orders:' || new.shop_id::text, 0));
    new.order_number := coalesce((select max(o.order_number) from public.orders o where o.shop_id = new.shop_id), 0) + 1;
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE. 1. The customer erasure only blanks the snapshot and the address, and nothing else may change.
  if current_setting('app.privacy_request', true) = 'on' and (new.customer_snapshot is distinct from old.customer_snapshot or new.shipping_address is distinct from old.shipping_address) then
    if (to_jsonb(new) - 'customer_snapshot' - 'shipping_address') <> (to_jsonb(old) - 'customer_snapshot' - 'shipping_address')
       or new.customer_snapshot <> '{}'::jsonb or new.shipping_address <> '{}'::jsonb then
      raise exception 'an erasure may only blank the customer snapshot and the address' using errcode = 'CD082';
    end if;
    return new;
  end if;
  -- 2. The link to a conversation is cut when the conversation is erased (the foreign key sets it to null), and nothing else changes.
  if new.conversation_id is null and old.conversation_id is not null
     and (to_jsonb(new) - 'conversation_id' - 'updated_at') = (to_jsonb(old) - 'conversation_id' - 'updated_at') then
    return new;
  end if;
  -- 3. Nothing changed: nothing to check.
  if (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return new;
  end if;
  -- 4. Identity never changes.
  if new.id <> old.id or new.shop_id <> old.shop_id or new.order_number <> old.order_number or new.customer_id <> old.customer_id
     or new.conversation_id is distinct from old.conversation_id or new.source_channel_key is distinct from old.source_channel_key or new.currency <> old.currency
     or new.placed_by_type <> old.placed_by_type or new.idempotency_key <> old.idempotency_key or new.created_at <> old.created_at then
    raise exception 'the identity of an order never changes' using errcode = 'CD083';
  end if;
  -- 5. A finished order is closed.
  if old.status in ('completed', 'cancelled') then
    raise exception 'a finished order does not change' using errcode = 'CD084';
  end if;
  -- 6. Optimistic concurrency: every change adds exactly 1 to the version.
  if new.version <> old.version + 1 then
    raise exception 'the version must go up by one' using errcode = 'CD085';
  end if;
  -- 7. Money, address and customer snapshot are the draft's; after it they are frozen.
  if old.status <> 'draft' and (new.subtotal_minor <> old.subtotal_minor or new.discount_minor <> old.discount_minor or new.delivery_fee_minor <> old.delivery_fee_minor
     or new.tax_minor <> old.tax_minor or new.total_minor <> old.total_minor or new.shipping_address <> old.shipping_address or new.customer_snapshot <> old.customer_snapshot) then
    raise exception 'the figures, the address and the customer snapshot are frozen after the draft' using errcode = 'CD086';
  end if;
  -- 8. The status.
  if new.status <> old.status then
    if v_actor = 'ai' then
      raise exception 'the AI never changes the status of an order' using errcode = 'CD087';
    end if;
    if not ((old.status || '>' || new.status) = any (v_pairs)) then
      raise exception 'invalid transition % to %', old.status, new.status using errcode = 'CD088';
    end if;
    if new.status = 'cancelled' and nullif(btrim(coalesce(new.cancel_reason, '')), '') is null then
      raise exception 'a cancellation needs a reason' using errcode = 'CD089';
    end if;
    if old.status = 'awaiting_approval' and new.status = 'accepted' then
      v_user := private.current_user_id();
      v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
      if v_actor <> 'user' or v_perms is null or not ('orders.approve' = any (v_perms)) then
        raise exception 'only a member with orders.approve approves an order' using errcode = 'CD090';
      end if;
      new.approved_by := v_user;
      new.approved_at := now();
    end if;
  end if;
  -- 9. Approval and cancel reason are set by the moves above, never by hand.
  if new.status = old.status and (new.cancel_reason is distinct from old.cancel_reason) then
    raise exception 'the cancel reason is set with the cancellation' using errcode = 'CD089';
  end if;
  if not (old.status = 'awaiting_approval' and new.status = 'accepted') and (new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at) then
    raise exception 'the approval is recorded by the approval move only' using errcode = 'CD090';
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function private.orders_guard() from public;
create trigger orders_guard before insert or update on public.orders for each row execute function private.orders_guard();

-- The history: one event for the start and one for every change of status. Written by this trigger only (definer), so no backend role needs INSERT.
create function private.orders_log() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.order_events (shop_id, order_id, from_status, to_status, actor_type, actor_id, metadata)
    values (new.shop_id, new.id, null, new.status, private.current_actor_type(), private.current_user_id(), jsonb_build_object('placed_by', new.placed_by_type));
  elsif new.status <> old.status then
    insert into public.order_events (shop_id, order_id, from_status, to_status, actor_type, actor_id, reason)
    values (new.shop_id, new.id, old.status, new.status, private.current_actor_type(), private.current_user_id(), new.cancel_reason);
  end if;
  return null;
end
$$;
revoke all on function private.orders_log() from public;
create trigger orders_log after insert or update on public.orders for each row execute function private.orders_log();

create function private.order_events_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'order events are append only' using errcode = 'CD081';
end
$$;
revoke all on function private.order_events_guard() from public;
create trigger order_events_no_update before update on public.order_events for each row execute function private.order_events_guard();
create trigger order_events_no_truncate before truncate on public.order_events for each statement execute function private.order_events_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_events enable row level security;

revoke all on public.orders, public.order_items, public.order_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- Orders: read, create, and change only the columns below. No delete (the 7 year purge is a later phase), no change of identity, and the approval,
-- the cancel reason's timing and `updated_at` are guarded by the trigger.
grant select, insert on public.orders to app_api, app_worker;
grant update (status, subtotal_minor, discount_minor, delivery_fee_minor, tax_minor, total_minor, delivery_fee_mode, payment_method_key, shipping_address, customer_snapshot, cancel_reason, version) on public.orders to app_api, app_worker;
-- Items: only while the order is a draft (the policies below). Events: read only.
grant select, insert, update, delete on public.order_items to app_api, app_worker;
grant select on public.order_events to app_api, app_worker;

create policy orders_api_read on public.orders for select to app_api
  using (shop_id = private.current_shop_id() and ('orders.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])) or current_setting('app.privacy_request', true) = 'on'));
create policy orders_api_insert on public.orders for insert to app_api
  with check (shop_id = private.current_shop_id() and 'orders.create' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy orders_api_update on public.orders for update to app_api
  using (shop_id = private.current_shop_id() and (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['orders.create', 'orders.approve', 'orders.cancel'] or current_setting('app.privacy_request', true) = 'on'))
  with check (shop_id = private.current_shop_id());
create policy orders_worker_read on public.orders for select to app_worker using (shop_id = private.current_shop_id());
create policy orders_worker_insert on public.orders for insert to app_worker with check (shop_id = private.current_shop_id());
create policy orders_worker_update on public.orders for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

create policy order_items_api_read on public.order_items for select to app_api
  using (shop_id = private.current_shop_id() and 'orders.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy order_items_api_write on public.order_items for all to app_api
  using (shop_id = private.current_shop_id() and 'orders.create' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]))
         and exists (select 1 from public.orders o where o.shop_id = order_items.shop_id and o.id = order_items.order_id and o.status = 'draft'))
  with check (shop_id = private.current_shop_id() and 'orders.create' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]))
         and exists (select 1 from public.orders o where o.shop_id = order_items.shop_id and o.id = order_items.order_id and o.status = 'draft'));
create policy order_items_worker_read on public.order_items for select to app_worker using (shop_id = private.current_shop_id());
create policy order_items_worker_write on public.order_items for all to app_worker
  using (shop_id = private.current_shop_id() and exists (select 1 from public.orders o where o.shop_id = order_items.shop_id and o.id = order_items.order_id and o.status = 'draft'))
  with check (shop_id = private.current_shop_id() and exists (select 1 from public.orders o where o.shop_id = order_items.shop_id and o.id = order_items.order_id and o.status = 'draft'));

create policy order_events_api_read on public.order_events for select to app_api
  using (shop_id = private.current_shop_id() and 'orders.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy order_events_worker_read on public.order_events for select to app_worker using (shop_id = private.current_shop_id());
