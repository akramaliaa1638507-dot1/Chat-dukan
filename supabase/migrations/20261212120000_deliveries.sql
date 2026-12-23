-- Phase 116 (old name 39 part 2), migration 49: the DELIVERY tables and the delivery state machine trigger. Forward-only. Written without a database: NOT run.
-- The rules as code are `shared/src/deliveries/states.ts` (phase 115); docs/02 section 76. What it does:
--   1. deliveries and delivery_events (tenant tables, row security, tenant-consistent foreign keys). One active delivery per order (partial unique index).
--   2. deliveries_guard repeats the move table of phase 115 (a test compares them with the code): only those moves, with the methods and actors the table
--      allows. The actor is known from the signed-in member: `delivery.assign` makes a merchant move, otherwise `delivery.update` makes a rider move, and a
--      rider moves only a delivery assigned to him. The system moves courier deliveries. The AI and an unknown actor change nothing.
--   3. Cash on delivery: `cod_amount_minor` is fixed when the delivery is opened and must equal the order's cash on delivery payment; the collected cash is
--      recorded ONCE before `delivered` (or in the same update, for a courier report), a delivery with cash due is never delivered without it, and the
--      settlement (`cod_settled_at`, set by the trigger) is the merchant's, once, for a delivered delivery with cash recorded.
--   4. A failure needs a reason code, a cancellation needs a reason; `attempts` counts the moves to `failed` and is written by the trigger.
--   5. The history (delivery_events) is written by a trigger only; no backend role can insert, update or delete it.
-- A rider sees and moves only deliveries assigned to him; a member with `delivery.assign` sees and moves all of the shop.
-- Honest limits: the trigger cannot see FACTS the service establishes (a courier's own report, that the rider really is at the door); the service of phase
-- 117 checks them. The order is NOT changed here: the order service reacts to the events (phase 117). No address is stored: the delivery reads the order's.
-- Deviation from docs/01 section 10: the status words are those of the courier status machine (`requested`, `in_transit`, `cancelled`), `assignee_user_id`
-- (a user with the rider role) replaces `assignee_membership_id`, and proof of delivery (OTP, photo) is not stored (no decision yet).
-- Error codes: CD123 opening rules, CD124 events append only, CD125 AI or unknown actor, CD126 identity or frozen fields, CD127 finished delivery,
-- CD128 version, CD129 invalid move or method or actor, CD130 permission or not the assigned rider, CD131 assignee is not an active rider, CD132 cash rules,
-- CD133 reason rules, CD134 an update that is not a move and not an allowed record (cash, tracking, settlement).

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  method text not null check (method in ('own_rider', 'courier')),
  courier_key text check (courier_key is null or courier_key ~ '^[a-z0-9_]{1,40}$'),
  assignee_user_id uuid references public.profiles (user_id),
  status text not null default 'requested' check (status in ('requested', 'assigned', 'picked_up', 'in_transit', 'delivered', 'failed', 'returned', 'cancelled')),
  requested_by_type text not null check (requested_by_type in ('merchant', 'system')),
  requested_by uuid references public.profiles (user_id),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  cod_amount_minor bigint check (cod_amount_minor is null or cod_amount_minor > 0),
  cod_collected_minor bigint check (cod_collected_minor is null or cod_collected_minor >= 0),
  cod_collected_at timestamptz,
  cod_settled_at timestamptz,
  failure_reason_code text check (failure_reason_code is null or failure_reason_code in ('customer_unreachable', 'customer_not_home', 'address_not_found', 'customer_refused', 'goods_damaged', 'payment_not_ready', 'other')),
  status_reason text check (status_reason is null or char_length(status_reason) between 1 and 500),
  attempts integer not null default 0 check (attempts >= 0),
  tracking_number text check (tracking_number is null or char_length(tracking_number) between 1 and 100),
  external_shipment_id text check (external_shipment_id is null or char_length(external_shipment_id) between 1 and 200),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deliveries_requested_by_pair check ((requested_by_type = 'merchant') = (requested_by is not null)),
  constraint deliveries_method_fields check ((method = 'courier') = (courier_key is not null) and (method = 'courier' or tracking_number is null and external_shipment_id is null)),
  -- A courier delivery has no rider; an own rider delivery has its rider from the assignment on.
  constraint deliveries_assignee check ((method = 'courier' and assignee_user_id is null)
    or (method = 'own_rider' and (assignee_user_id is not null) = (status in ('assigned', 'picked_up', 'in_transit', 'delivered', 'failed', 'returned')))
    or (method = 'own_rider' and status = 'cancelled')),
  constraint deliveries_failure_reason check (status <> 'failed' or failure_reason_code is not null),
  constraint deliveries_cancel_reason check (status <> 'cancelled' or status_reason is not null),
  constraint deliveries_cod_collected_pair check ((cod_collected_minor is null) = (cod_collected_at is null)),
  constraint deliveries_cod_fields check (cod_collected_minor is null or cod_amount_minor is not null),
  -- Cash first: a delivered delivery with cash due has the collected cash recorded.
  constraint deliveries_cash_first check (status <> 'delivered' or cod_amount_minor is null or cod_collected_minor is not null),
  constraint deliveries_settled check (cod_settled_at is null or (status = 'delivered' and cod_collected_minor > 0)),
  constraint deliveries_shop_id_id_key unique (shop_id, id),
  constraint deliveries_idempotency_key unique (shop_id, idempotency_key),
  constraint deliveries_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id)
);
-- One active delivery per order. A failed delivery no longer blocks: the merchant may send the goods again (a new record).
create unique index deliveries_one_active_per_order on public.deliveries (shop_id, order_id) where status in ('requested', 'assigned', 'picked_up', 'in_transit');
create index deliveries_by_order on public.deliveries (shop_id, order_id);
create index deliveries_by_status on public.deliveries (shop_id, status, created_at desc);
create index deliveries_by_assignee on public.deliveries (shop_id, assignee_user_id, status) where assignee_user_id is not null;

create table public.delivery_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  delivery_id uuid not null,
  from_status text check (from_status is null or from_status in ('requested', 'assigned', 'picked_up', 'in_transit', 'delivered', 'failed', 'returned', 'cancelled')),
  to_status text not null check (to_status in ('requested', 'assigned', 'picked_up', 'in_transit', 'delivered', 'failed', 'returned', 'cancelled')),
  actor_type text not null check (actor_type in ('user', 'system')),
  actor_id uuid,
  reason_code text,
  reason text check (reason is null or char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  constraint delivery_events_delivery_fk foreign key (shop_id, delivery_id) references public.deliveries (shop_id, id) on delete cascade
);
create index delivery_events_by_delivery on public.delivery_events (shop_id, delivery_id, created_at);

-- ---------------------------------------------------------------- what the triggers may know about the order and the riders

-- The order of the shop of the transaction: its status and the cash on delivery due (the amount of its cash on delivery payment that is not cancelled).
-- Definer: the caller may not read orders or payments.
create function private.delivery_order_facts(p_shop uuid, p_order uuid)
returns table (status text, currency text, cod_due_minor bigint)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD123';
  end if;
  return query
    select o.status, o.currency,
           (select p.amount_minor from public.payments p where p.shop_id = o.shop_id and p.order_id = o.id and p.method_key = 'cod' and p.status in ('pending', 'confirmed') order by p.created_at limit 1)::bigint
      from public.orders o where o.shop_id = p_shop and o.id = p_order;
end
$$;
revoke all on function private.delivery_order_facts(uuid, uuid) from public;
grant execute on function private.delivery_order_facts(uuid, uuid) to app_api, app_worker;

-- Is this user an active member of the shop with the rider role?
create function private.is_active_rider(p_shop uuid, p_user uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m join public.roles r on r.id = m.role_id
     where m.shop_id = p_shop and m.user_id = p_user and m.status = 'active' and r.key = 'rider'
  )
$$;
revoke all on function private.is_active_rider(uuid, uuid) from public;
grant execute on function private.is_active_rider(uuid, uuid) to app_api, app_worker;

-- ---------------------------------------------------------------- the delivery state machine trigger

create function private.deliveries_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Every move of docs/02 section 76.1 except the opening (the INSERT below), as from>to|methods|actors. Compared with shared/src/deliveries/states.ts by a test.
  v_moves constant text[] := array[
    'requested>assigned|own_rider|merchant',
    'assigned>picked_up|own_rider|rider,merchant',
    'picked_up>in_transit|own_rider|rider,merchant',
    'in_transit>delivered|own_rider|rider,merchant',
    'picked_up>failed|own_rider|rider,merchant',
    'in_transit>failed|own_rider|rider,merchant',
    'failed>returned|own_rider|merchant',
    'picked_up>returned|own_rider|merchant',
    'in_transit>returned|own_rider|merchant',
    'requested>assigned|courier|system',
    'requested>picked_up|courier|system',
    'requested>in_transit|courier|system',
    'requested>delivered|courier|system',
    'requested>failed|courier|system',
    'assigned>picked_up|courier|system',
    'assigned>in_transit|courier|system',
    'assigned>delivered|courier|system',
    'assigned>failed|courier|system',
    'picked_up>in_transit|courier|system',
    'picked_up>delivered|courier|system',
    'picked_up>failed|courier|system',
    'picked_up>returned|courier|system',
    'in_transit>delivered|courier|system',
    'in_transit>failed|courier|system',
    'in_transit>returned|courier|system',
    'failed>returned|courier|system',
    'requested>cancelled|own_rider,courier|merchant,system',
    'assigned>cancelled|own_rider,courier|merchant,system'
  ];
  v_actor text := private.current_actor_type();
  v_who text;
  v_user uuid;
  v_perms text[];
  v_row text;
  v_order record;
  v_settle boolean := false;
begin
  if tg_op = 'INSERT' then
    if v_actor not in ('system', 'user') then
      raise exception 'only the system or a signed-in member opens a delivery' using errcode = 'CD123';
    end if;
    v_who := case v_actor when 'user' then 'merchant' else 'system' end;
    if new.requested_by_type <> v_who then
      raise exception 'a delivery is opened in the name of its actor' using errcode = 'CD123';
    end if;
    if new.status <> 'requested' or new.version <> 1 or new.attempts <> 0 or new.assignee_user_id is not null or new.cod_collected_minor is not null or new.cod_settled_at is not null
       or new.failure_reason_code is not null or new.status_reason is not null or new.tracking_number is not null or new.external_shipment_id is not null then
      raise exception 'a new delivery is requested: no rider, no cash, no reason, no tracking yet' using errcode = 'CD123';
    end if;
    if v_who = 'merchant' then
      v_user := private.current_user_id();
      v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
      if v_perms is null or not ('delivery.assign' = any (v_perms)) then
        raise exception 'only a member with delivery.assign opens a delivery' using errcode = 'CD130';
      end if;
      new.requested_by := v_user;
    elsif new.requested_by is not null then
      raise exception 'only a merchant request names a person' using errcode = 'CD123';
    end if;
    select f.status, f.currency, f.cod_due_minor into v_order from private.delivery_order_facts(new.shop_id, new.order_id) f;
    if not found or v_order.status not in ('confirmed', 'fulfilling') or v_order.currency <> new.currency then
      raise exception 'a delivery is opened for a confirmed order, in its currency' using errcode = 'CD123';
    end if;
    if new.cod_amount_minor is distinct from v_order.cod_due_minor then
      raise exception 'the cash on delivery of a delivery is the amount of the order''s cash on delivery payment, or none' using errcode = 'CD132';
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE. 1. Nothing changed.
  if (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return new;
  end if;
  -- 2. Only a person or the system changes a delivery.
  if v_actor not in ('system', 'user') then
    raise exception 'only the system or a signed-in member changes a delivery' using errcode = 'CD125';
  end if;
  if v_actor = 'user' then
    v_user := private.current_user_id();
    v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
    if v_perms is null then
      raise exception 'only a member of the shop changes a delivery' using errcode = 'CD130';
    end if;
    v_who := case when 'delivery.assign' = any (v_perms) then 'merchant' when 'delivery.update' = any (v_perms) then 'rider' else null end;
    if v_who is null then
      raise exception 'a member needs delivery.assign or delivery.update' using errcode = 'CD130';
    end if;
    -- A rider moves only a delivery assigned to him.
    if v_who = 'rider' and old.assignee_user_id is distinct from v_user then
      raise exception 'a rider changes only his own delivery' using errcode = 'CD130';
    end if;
  else
    v_who := 'system';
  end if;
  -- 3. Identity and the request never change.
  if new.id <> old.id or new.shop_id <> old.shop_id or new.order_id <> old.order_id or new.method <> old.method or new.courier_key is distinct from old.courier_key
     or new.requested_by_type <> old.requested_by_type or new.requested_by is distinct from old.requested_by or new.currency <> old.currency
     or new.cod_amount_minor is distinct from old.cod_amount_minor or new.idempotency_key <> old.idempotency_key or new.created_at <> old.created_at then
    raise exception 'the identity and the request of a delivery never change' using errcode = 'CD126';
  end if;
  -- 4. The settlement: the one change a delivered delivery accepts, once, by the merchant.
  if old.status = 'delivered' and new.status = 'delivered' and old.cod_settled_at is null and new.cod_settled_at is not null then
    v_settle := true;
  end if;
  if old.status in ('delivered', 'returned', 'cancelled') and not v_settle then
    raise exception 'a finished delivery does not change' using errcode = 'CD127';
  end if;
  -- 5. Optimistic concurrency.
  if new.version <> old.version + 1 then
    raise exception 'the version must go up by one' using errcode = 'CD128';
  end if;
  if v_settle then
    if v_who <> 'merchant' or old.cod_collected_minor is null or old.cod_collected_minor <= 0 then
      raise exception 'the cash is settled by the merchant, once, after cash was recorded' using errcode = 'CD132';
    end if;
    if new.status_reason is distinct from old.status_reason or new.cod_collected_minor is distinct from old.cod_collected_minor or new.assignee_user_id is distinct from old.assignee_user_id then
      raise exception 'a settlement changes nothing else' using errcode = 'CD134';
    end if;
    new.cod_settled_at := now();
    new.updated_at := now();
    return new;
  end if;
  if new.cod_settled_at is distinct from old.cod_settled_at then
    raise exception 'the cash is settled only for a delivered delivery' using errcode = 'CD132';
  end if;

  -- 6. Not a move: only two records are accepted. (a) the collected cash, once, while the goods are on the way; (b) the courier's tracking data, once, by the system.
  if new.status = old.status then
    if old.cod_collected_minor is null and new.cod_collected_minor is not null and old.status = 'in_transit' and old.cod_amount_minor is not null
       and new.assignee_user_id is not distinct from old.assignee_user_id and new.tracking_number is not distinct from old.tracking_number
       and new.external_shipment_id is not distinct from old.external_shipment_id and new.failure_reason_code is not distinct from old.failure_reason_code
       and new.status_reason is not distinct from old.status_reason then
      new.cod_collected_at := now();
      new.updated_at := now();
      return new;
    end if;
    if v_who = 'system' and old.method = 'courier' and old.status in ('requested', 'assigned', 'picked_up', 'in_transit')
       and (new.tracking_number is distinct from old.tracking_number or new.external_shipment_id is distinct from old.external_shipment_id)
       and (old.tracking_number is null or new.tracking_number is not distinct from old.tracking_number) and (old.external_shipment_id is null or new.external_shipment_id is not distinct from old.external_shipment_id)
       and new.cod_collected_minor is not distinct from old.cod_collected_minor and new.assignee_user_id is not distinct from old.assignee_user_id
       and new.failure_reason_code is not distinct from old.failure_reason_code and new.status_reason is not distinct from old.status_reason then
      new.updated_at := now();
      return new;
    end if;
    raise exception 'a delivery changes only with a move, the cash record or the courier''s tracking data' using errcode = 'CD134';
  end if;

  -- 7. A move.
  select m into v_row
    from unnest(v_moves) as m
   where split_part(m, '|', 1) = old.status || '>' || new.status
     and old.method = any (string_to_array(split_part(m, '|', 2), ','))
     and v_who = any (string_to_array(split_part(m, '|', 3), ','));
  if v_row is null then
    if not exists (select 1 from unnest(v_moves) as m where split_part(m, '|', 1) = old.status || '>' || new.status) then
      raise exception 'invalid transition % to %', old.status, new.status using errcode = 'CD129';
    end if;
    raise exception 'the % move % to % is not allowed for this method or this actor', v_who, old.status, new.status using errcode = 'CD129';
  end if;
  -- The rider of an own rider delivery is chosen when it is assigned, never changed otherwise.
  if new.status = 'assigned' and old.method = 'own_rider' then
    if new.assignee_user_id is null or not private.is_active_rider(new.shop_id, new.assignee_user_id) then
      raise exception 'the assignee must be an active member with the rider role' using errcode = 'CD131';
    end if;
  elsif new.assignee_user_id is distinct from old.assignee_user_id then
    raise exception 'the rider is chosen when the delivery is assigned' using errcode = 'CD126';
  end if;
  -- Cash: recorded once, before the delivery is delivered or in the same update (a courier's report).
  if new.cod_collected_minor is distinct from old.cod_collected_minor then
    if old.cod_collected_minor is not null or new.status <> 'delivered' or new.cod_amount_minor is null then
      raise exception 'the collected cash is recorded once, while the goods are on the way or with the delivery' using errcode = 'CD132';
    end if;
    new.cod_collected_at := now();
  end if;
  if new.status = 'delivered' and new.cod_amount_minor is not null and new.cod_collected_minor is null then
    raise exception 'cash comes first: record the collected cash before the delivery is delivered' using errcode = 'CD132';
  end if;
  -- Reasons and the attempts.
  if new.status = 'failed' then
    if new.failure_reason_code is null then
      raise exception 'a failure needs a reason code' using errcode = 'CD133';
    end if;
    new.attempts := old.attempts + 1;
  elsif new.failure_reason_code is distinct from old.failure_reason_code then
    raise exception 'the failure reason is set with a failure' using errcode = 'CD133';
  end if;
  if new.status = 'cancelled' then
    if nullif(btrim(coalesce(new.status_reason, '')), '') is null then
      raise exception 'a cancellation needs a reason' using errcode = 'CD133';
    end if;
  elsif new.status_reason is distinct from old.status_reason then
    raise exception 'the reason is set with a cancellation' using errcode = 'CD133';
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function private.deliveries_guard() from public;
create trigger deliveries_guard before insert or update on public.deliveries for each row execute function private.deliveries_guard();

create function private.deliveries_log() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.delivery_events (shop_id, delivery_id, from_status, to_status, actor_type, actor_id)
    values (new.shop_id, new.id, null, new.status, private.current_actor_type(), private.current_user_id());
  elsif new.status <> old.status then
    insert into public.delivery_events (shop_id, delivery_id, from_status, to_status, actor_type, actor_id, reason_code, reason)
    values (new.shop_id, new.id, old.status, new.status, private.current_actor_type(), private.current_user_id(), new.failure_reason_code, new.status_reason);
  end if;
  return null;
end
$$;
revoke all on function private.deliveries_log() from public;
create trigger deliveries_log after insert or update on public.deliveries for each row execute function private.deliveries_log();

create function private.delivery_events_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'delivery events are append only' using errcode = 'CD124';
end
$$;
revoke all on function private.delivery_events_guard() from public;
create trigger delivery_events_no_update before update on public.delivery_events for each row execute function private.delivery_events_guard();
create trigger delivery_events_no_truncate before truncate on public.delivery_events for each statement execute function private.delivery_events_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.deliveries enable row level security;
alter table public.delivery_events enable row level security;
revoke all on public.deliveries, public.delivery_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- No delete (the 7 year purge is a later phase). Identity, the cash amount, the attempts and the times other than the settlement have no update right.
grant select, insert on public.deliveries to app_api, app_worker;
grant update (status, assignee_user_id, cod_collected_minor, cod_settled_at, failure_reason_code, status_reason, tracking_number, external_shipment_id, version) on public.deliveries to app_api, app_worker;
grant select on public.delivery_events to app_api, app_worker;

-- A member with delivery.assign sees every delivery of the shop; a rider (delivery.read) only those assigned to him; a privacy export may read.
create policy deliveries_api_read on public.deliveries for select to app_api
  using (shop_id = private.current_shop_id() and (
    'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]))
    or ('delivery.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])) and assignee_user_id = private.current_user_id())
    or current_setting('app.privacy_request', true) = 'on'));
create policy deliveries_api_insert on public.deliveries for insert to app_api
  with check (shop_id = private.current_shop_id() and 'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy deliveries_api_update on public.deliveries for update to app_api
  using (shop_id = private.current_shop_id() and (
    'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]))
    or ('delivery.update' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])) and assignee_user_id = private.current_user_id())))
  with check (shop_id = private.current_shop_id());
create policy deliveries_worker_read on public.deliveries for select to app_worker using (shop_id = private.current_shop_id());
create policy deliveries_worker_insert on public.deliveries for insert to app_worker with check (shop_id = private.current_shop_id());
create policy deliveries_worker_update on public.deliveries for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

create policy delivery_events_api_read on public.delivery_events for select to app_api
  using (shop_id = private.current_shop_id() and 'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy delivery_events_worker_read on public.delivery_events for select to app_worker using (shop_id = private.current_shop_id());
