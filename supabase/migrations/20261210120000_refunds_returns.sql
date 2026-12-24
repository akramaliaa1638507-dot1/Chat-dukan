-- Phase 111 (old name 38 part 2), migration 47: the REFUND and RETURN tables, their state machine triggers, and the link to the payment. Forward-only.
-- Written without a database: NOT run. The rules as code are `shared/src/refunds/states.ts` and `shared/src/returns/states.ts` (phase 110); docs/02 section 75.
--   1. refunds, refund_events, returns, return_items, return_events (tenant tables, row level security, tenant-consistent foreign keys).
--   2. refunds_guard and returns_guard repeat the move tables of phase 110 (a test compares them with the code): only those moves, with the modes and the
--      actors the table allows; a finished record never changes; the AI and an unknown actor never change anything (the AI may only OPEN a record, in its own
--      name, with codes and no free text); a merchant needs `refunds.approve` (opening also accepts `payments.review`); approval and rejection are recorded
--      by the trigger (who and when).
--   3. The sum rule is held by the database too: a refund is opened or approved only while (approved + processing + completed refunds) + this one <= the
--      payment, with the payment row locked, so two approvals cannot together exceed it. The payment must be confirmed or partly refunded, in the refund's
--      currency, and belong to the refund's order.
--   4. When a refund becomes `completed`, a definer trigger adds its amount to the payment (`refunded_minor`, status partially_refunded or refunded). This
--      REPLACES private.payments_guard (migration 46): the refund moves and `refunded_minor` change ONLY inside that trigger (a session flag plus trigger
--      depth), and the sum must equal the completed refunds. Nobody can write `refunded_minor` or a refund move by hand.
--   5. Histories (refund_events, return_events) are written by triggers only; no backend role can insert, update or delete them.
-- Honest limits: the trigger cannot see the FACTS the code checks (the merchant really gave the money back, the provider's own answer); the service of
-- phase 112 checks them and only then writes. A return window (days) is a setting that does not exist yet: the service checks it. Return items are not
-- checked against other returns of the same order (the service does). Deviation from docs/01: `approved_by` is `decided_by` and `decided_at`, because a
-- rejection is a person's decision too; there is no free text note (reason codes only), so nothing personal is stored.
-- Error codes. Refunds: CD102 opening rules, CD103 events append only, CD104 identity or frozen fields, CD105 finished refund, CD106 version, CD107 AI or
-- unknown actor, CD108 invalid move or mode or actor, CD109 permission, CD110 amount or payment rules, CD111 reason, evidence or decision set by hand.
-- Returns: CD113 opening rules, CD114 events append only, CD115 identity or frozen fields, CD116 finished return, CD117 version, CD118 AI or unknown actor,
-- CD119 invalid move or actor, CD120 permission, CD121 reason or outcome rules, CD122 return items. CD112: the payment changes for a refund only through the
-- refund trigger (migration 46 used CD100 for the same; it keeps CD100).

create table public.returns (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'received', 'closed')),
  requested_by_type text not null check (requested_by_type in ('merchant', 'ai', 'system')),
  requested_by uuid references public.profiles (user_id),
  reason_code text not null check (reason_code in ('customer_returned_item', 'item_damaged', 'wrong_item', 'item_not_delivered', 'order_cancelled_after_payment', 'paid_twice', 'overpaid', 'price_dispute', 'goodwill', 'other')),
  outcome text check (outcome is null or outcome in ('refund_requested', 'replacement_sent', 'no_remedy', 'item_never_sent')),
  status_reason text check (status_reason is null or char_length(status_reason) between 1 and 500),
  decided_by uuid references public.profiles (user_id),
  decided_at timestamptz,
  received_at timestamptz,
  closed_at timestamptz,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint returns_requested_by_pair check ((requested_by_type = 'merchant') = (requested_by is not null)),
  constraint returns_decided_pair check ((decided_by is null) = (decided_at is null)),
  -- A request has no decision yet; every later status was decided by a person (the one exception: the system closing an approved return whose item never came).
  constraint returns_decided_after_request check (status = 'requested' or decided_at is not null),
  constraint returns_outcome_iff_closed check ((status = 'closed') = (outcome is not null)),
  constraint returns_closed_time check ((status = 'closed') = (closed_at is not null)),
  constraint returns_received_time check ((status in ('received', 'closed') and outcome is distinct from 'item_never_sent') = (received_at is not null)),
  constraint returns_reason_for_rejection check (status <> 'rejected' or status_reason is not null),
  constraint returns_shop_id_id_key unique (shop_id, id),
  -- Lets a refund prove that its return belongs to the same order (foreign key on three columns).
  constraint returns_shop_id_id_order_key unique (shop_id, id, order_id),
  constraint returns_idempotency_key unique (shop_id, idempotency_key),
  constraint returns_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id)
);
-- One open return per order.
create unique index returns_one_open_per_order on public.returns (shop_id, order_id) where status in ('requested', 'approved', 'received');
create index returns_by_order on public.returns (shop_id, order_id);
create index returns_by_status on public.returns (shop_id, status, created_at desc);

-- return_items points at an order line together with its shop, so order_items needs this key (migration 41 did not add it).
alter table public.order_items add constraint order_items_shop_id_id_key unique (shop_id, id);

create table public.return_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  return_id uuid not null,
  order_item_id uuid not null,
  quantity integer not null check (quantity > 0 and quantity <= 100000),
  created_at timestamptz not null default now(),
  constraint return_items_unique unique (shop_id, return_id, order_item_id),
  constraint return_items_return_fk foreign key (shop_id, return_id) references public.returns (shop_id, id) on delete cascade,
  constraint return_items_item_fk foreign key (shop_id, order_item_id) references public.order_items (shop_id, id)
);
create index return_items_by_return on public.return_items (shop_id, return_id);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  payment_id uuid not null,
  order_id uuid not null,
  return_id uuid,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'processing', 'completed', 'failed')),
  -- manual: the merchant gives the money back outside ChatDukan and records it. gateway: the provider refunds (only for a link payment whose adapter can).
  mode text not null check (mode in ('manual', 'gateway')),
  reason_code text not null check (reason_code in ('customer_returned_item', 'item_damaged', 'wrong_item', 'item_not_delivered', 'order_cancelled_after_payment', 'paid_twice', 'overpaid', 'price_dispute', 'goodwill', 'other')),
  requested_by_type text not null check (requested_by_type in ('merchant', 'ai', 'system')),
  requested_by uuid references public.profiles (user_id),
  decided_by uuid references public.profiles (user_id),
  decided_at timestamptz,
  status_reason text check (status_reason is null or char_length(status_reason) between 1 and 500),
  external_refund_id text check (external_refund_id is null or char_length(external_refund_id) between 1 and 200),
  completed_at timestamptz,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint refunds_requested_by_pair check ((requested_by_type = 'merchant') = (requested_by is not null)),
  constraint refunds_decided_pair check ((decided_by is null) = (decided_at is null)),
  -- A request has no decision; every later status was decided by a person (approval or rejection).
  constraint refunds_decided_after_request check ((status = 'requested') = (decided_at is null)),
  constraint refunds_reason_for_end check (status not in ('rejected', 'failed') or status_reason is not null),
  constraint refunds_completed_time check ((status = 'completed') = (completed_at is not null)),
  constraint refunds_gateway_fields check (external_refund_id is null or mode = 'gateway'),
  constraint refunds_shop_id_id_key unique (shop_id, id),
  constraint refunds_idempotency_key unique (shop_id, idempotency_key),
  constraint refunds_payment_fk foreign key (shop_id, payment_id) references public.payments (shop_id, id),
  constraint refunds_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id),
  constraint refunds_return_fk foreign key (shop_id, return_id, order_id) references public.returns (shop_id, id, order_id)
);
create index refunds_by_payment on public.refunds (shop_id, payment_id);
create index refunds_by_order on public.refunds (shop_id, order_id);
create index refunds_by_status on public.refunds (shop_id, status, created_at desc);

create table public.refund_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  refund_id uuid not null,
  from_status text check (from_status is null or from_status in ('requested', 'approved', 'rejected', 'processing', 'completed', 'failed')),
  to_status text not null check (to_status in ('requested', 'approved', 'rejected', 'processing', 'completed', 'failed')),
  actor_type text not null check (actor_type in ('user', 'system', 'ai')),
  actor_id uuid,
  reason text check (reason is null or char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  constraint refund_events_refund_fk foreign key (shop_id, refund_id) references public.refunds (shop_id, id) on delete cascade
);
create index refund_events_by_refund on public.refund_events (shop_id, refund_id, created_at);

create table public.return_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  return_id uuid not null,
  from_status text check (from_status is null or from_status in ('requested', 'approved', 'rejected', 'received', 'closed')),
  to_status text not null check (to_status in ('requested', 'approved', 'rejected', 'received', 'closed')),
  actor_type text not null check (actor_type in ('user', 'system', 'ai')),
  actor_id uuid,
  reason text check (reason is null or char_length(reason) <= 500),
  created_at timestamptz not null default now(),
  constraint return_events_return_fk foreign key (shop_id, return_id) references public.returns (shop_id, id) on delete cascade
);
create index return_events_by_return on public.return_events (shop_id, return_id, created_at);

-- ---------------------------------------------------------------- what the triggers may know about the payment and the order

-- One payment of the shop of the transaction, LOCKED, with the sum of its refunds that are approved, in progress or done. The caller of the trigger may not
-- read payments. Locking the payment row makes two approvals take turns, so the sum check cannot be raced.
create function private.refund_payment_facts(p_shop uuid, p_payment uuid)
returns table (order_id uuid, status text, method_key text, currency text, amount_minor bigint, committed_minor bigint)
language plpgsql security definer
set search_path = ''
as $$
declare
  v record;
begin
  if p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD102';
  end if;
  select p.order_id, p.status, p.method_key, p.currency, p.amount_minor into v
    from public.payments p where p.shop_id = p_shop and p.id = p_payment for update;
  if not found then
    return;
  end if;
  return query select v.order_id, v.status, v.method_key, v.currency, v.amount_minor,
    coalesce((select sum(r.amount_minor) from public.refunds r where r.shop_id = p_shop and r.payment_id = p_payment and r.status in ('approved', 'processing', 'completed')), 0)::bigint;
end
$$;
revoke all on function private.refund_payment_facts(uuid, uuid) from public;
grant execute on function private.refund_payment_facts(uuid, uuid) to app_api, app_worker;

create function private.return_order_status(p_shop uuid, p_order uuid) returns text
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD113';
  end if;
  return (select o.status from public.orders o where o.shop_id = p_shop and o.id = p_order);
end
$$;
revoke all on function private.return_order_status(uuid, uuid) from public;
grant execute on function private.return_order_status(uuid, uuid) to app_api, app_worker;

-- ---------------------------------------------------------------- the refund state machine trigger

create function private.refunds_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Every move of docs/02 section 75.1 except the opening (the INSERT below), as from>to|modes|actors. Compared with shared/src/refunds/states.ts by a test.
  v_moves constant text[] := array[
    'requested>approved|manual,gateway|merchant',
    'requested>rejected|manual,gateway|merchant',
    'approved>completed|manual|merchant',
    'approved>processing|gateway|system',
    'approved>failed|manual,gateway|merchant,system',
    'processing>completed|gateway|system',
    'processing>failed|gateway|system'
  ];
  v_actor text := private.current_actor_type();
  v_who text;
  v_user uuid;
  v_perms text[];
  v_row text;
  v_parts text[];
  v_pay record;
begin
  if tg_op = 'INSERT' then
    if v_actor not in ('system', 'user', 'ai') then
      raise exception 'only the system, a signed-in member or the AI opens a refund request' using errcode = 'CD102';
    end if;
    v_who := case v_actor when 'user' then 'merchant' else v_actor end;
    if new.requested_by_type <> v_who then
      raise exception 'a refund is opened in the name of its actor' using errcode = 'CD102';
    end if;
    if new.status <> 'requested' or new.version <> 1 or new.decided_by is not null or new.decided_at is not null or new.status_reason is not null
       or new.external_refund_id is not null or new.completed_at is not null then
      raise exception 'a new refund is requested, with no decision, no reason and no provider id' using errcode = 'CD102';
    end if;
    if v_who = 'merchant' then
      v_user := private.current_user_id();
      v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
      if v_perms is null or not (v_perms && array['refunds.approve', 'payments.review']) then
        raise exception 'only a member with refunds.approve or payments.review opens a refund' using errcode = 'CD109';
      end if;
      new.requested_by := v_user;
    elsif new.requested_by is not null then
      raise exception 'only a merchant request names a person' using errcode = 'CD102';
    end if;
    select f.order_id, f.status, f.method_key, f.currency, f.amount_minor, f.committed_minor into v_pay from private.refund_payment_facts(new.shop_id, new.payment_id) f;
    if not found or v_pay.order_id <> new.order_id or v_pay.currency <> new.currency then
      raise exception 'a refund belongs to a payment of its order, in its currency' using errcode = 'CD102';
    end if;
    if v_pay.status not in ('confirmed', 'partially_refunded') then
      raise exception 'only a paid payment can be refunded' using errcode = 'CD110';
    end if;
    if v_pay.committed_minor + new.amount_minor > v_pay.amount_minor then
      raise exception 'the refunds would exceed the payment' using errcode = 'CD110';
    end if;
    if new.mode = 'gateway' and v_pay.method_key <> 'gateway_link' then
      raise exception 'only a link payment can be refunded through a provider' using errcode = 'CD102';
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE. 1. Nothing changed: nothing to check.
  if (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return new;
  end if;
  -- 2. Only a person or the system changes a refund. The AI, and an actor that is not said, never do.
  if v_actor not in ('system', 'user') then
    raise exception 'only the system or a signed-in member changes a refund' using errcode = 'CD107';
  end if;
  v_who := case v_actor when 'user' then 'merchant' else 'system' end;
  -- 3. Identity and the request never change.
  if new.id <> old.id or new.shop_id <> old.shop_id or new.payment_id <> old.payment_id or new.order_id <> old.order_id or new.return_id is distinct from old.return_id
     or new.amount_minor <> old.amount_minor or new.currency <> old.currency or new.mode <> old.mode or new.reason_code <> old.reason_code
     or new.requested_by_type <> old.requested_by_type or new.requested_by is distinct from old.requested_by or new.idempotency_key <> old.idempotency_key
     or new.created_at <> old.created_at then
    raise exception 'the identity and the request of a refund never change' using errcode = 'CD104';
  end if;
  -- 4. A finished refund is closed.
  if old.status in ('rejected', 'completed', 'failed') then
    raise exception 'a finished refund does not change' using errcode = 'CD105';
  end if;
  -- 5. Optimistic concurrency.
  if new.version <> old.version + 1 then
    raise exception 'the version must go up by one' using errcode = 'CD106';
  end if;
  -- 6. Every change is a move: a change of the provider id or the reason without a move is refused.
  if new.status = old.status then
    raise exception 'a refund changes only with a move' using errcode = 'CD108';
  end if;
  select m into v_row from unnest(v_moves) m where split_part(m, '|', 1) = old.status || '>' || new.status;
  if v_row is null then
    raise exception 'invalid transition % to %', old.status, new.status using errcode = 'CD108';
  end if;
  v_parts := string_to_array(v_row, '|');
  if not (old.mode = any (string_to_array(v_parts[2], ','))) or not (v_who = any (string_to_array(v_parts[3], ','))) then
    raise exception 'the % move % to % is not allowed for this mode or this actor', v_who, old.status, new.status using errcode = 'CD108';
  end if;
  -- 7. A merchant needs refunds.approve.
  if v_who = 'merchant' then
    v_user := private.current_user_id();
    v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
    if v_perms is null or not ('refunds.approve' = any (v_perms)) then
      raise exception 'only a member with refunds.approve changes a refund' using errcode = 'CD109';
    end if;
  end if;
  -- 8. The decision, the reason and the provider id are written with the move, by this trigger or from the move, never by hand.
  if new.status not in ('approved', 'rejected') and (new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at) then
    raise exception 'the decision is recorded by the trigger with the move' using errcode = 'CD111';
  end if;
  if new.status in ('approved', 'rejected') then
    -- The decision of a person, with the sums as they are NOW (the payment row is locked here).
    new.decided_by := v_user;
    new.decided_at := now();
    if new.status = 'approved' then
      select f.status, f.amount_minor, f.committed_minor into v_pay from private.refund_payment_facts(new.shop_id, new.payment_id) f;
      if not found or v_pay.status not in ('confirmed', 'partially_refunded') then
        raise exception 'only a paid payment can be refunded' using errcode = 'CD110';
      end if;
      if v_pay.committed_minor + new.amount_minor > v_pay.amount_minor then
        raise exception 'the refunds would exceed the payment' using errcode = 'CD110';
      end if;
    end if;
  end if;
  if new.status in ('rejected', 'failed') then
    if nullif(btrim(coalesce(new.status_reason, '')), '') is null then
      raise exception 'a rejection or a failure needs a reason' using errcode = 'CD111';
    end if;
  elsif new.status_reason is distinct from old.status_reason then
    raise exception 'the reason is set with a rejection or a failure' using errcode = 'CD111';
  end if;
  if new.status in ('processing', 'completed') and old.mode = 'gateway' then
    if new.status = 'completed' and nullif(btrim(coalesce(new.external_refund_id, old.external_refund_id, '')), '') is null then
      raise exception 'a provider refund is completed with the provider''s id' using errcode = 'CD111';
    end if;
  elsif new.external_refund_id is distinct from old.external_refund_id then
    raise exception 'the provider id is set while a provider refund is processed or completed' using errcode = 'CD111';
  end if;
  if new.status = 'completed' then
    new.completed_at := now();
  elsif new.completed_at is distinct from old.completed_at then
    raise exception 'the completion time is written with the completion' using errcode = 'CD111';
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function private.refunds_guard() from public;
create trigger refunds_guard before insert or update on public.refunds for each row execute function private.refunds_guard();

-- A completed refund is added to the payment. Definer: the caller (a merchant with refunds.approve) may not change payments. The flag and the trigger depth
-- are what private.payments_guard (below) looks for; it also checks the sum against the completed refunds.
create function private.refunds_apply_to_payment() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    perform set_config('app.refund_apply', 'on', true);
    update public.payments p
       set refunded_minor = p.refunded_minor + new.amount_minor,
           status = case when p.refunded_minor + new.amount_minor = p.amount_minor then 'refunded' else 'partially_refunded' end,
           version = p.version + 1
     where p.shop_id = new.shop_id and p.id = new.payment_id;
    perform set_config('app.refund_apply', 'off', true);
  end if;
  return null;
end
$$;
revoke all on function private.refunds_apply_to_payment() from public;
create trigger refunds_apply_to_payment after update on public.refunds for each row execute function private.refunds_apply_to_payment();

create function private.refunds_log() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.refund_events (shop_id, refund_id, from_status, to_status, actor_type, actor_id)
    values (new.shop_id, new.id, null, new.status, private.current_actor_type(), private.current_user_id());
  elsif new.status <> old.status then
    insert into public.refund_events (shop_id, refund_id, from_status, to_status, actor_type, actor_id, reason)
    values (new.shop_id, new.id, old.status, new.status, private.current_actor_type(), private.current_user_id(), new.status_reason);
  end if;
  return null;
end
$$;
revoke all on function private.refunds_log() from public;
create trigger refunds_log after insert or update on public.refunds for each row execute function private.refunds_log();

create function private.refund_events_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'refund events are append only' using errcode = 'CD103';
end
$$;
revoke all on function private.refund_events_guard() from public;
create trigger refund_events_no_update before update on public.refund_events for each row execute function private.refund_events_guard();
create trigger refund_events_no_truncate before truncate on public.refund_events for each statement execute function private.refund_events_guard();

-- ---------------------------------------------------------------- the return state machine trigger

create function private.returns_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Every move of docs/02 section 75.2 except the opening, as from>to|actors. Compared with shared/src/returns/states.ts by a test.
  v_moves constant text[] := array[
    'requested>approved|merchant',
    'requested>rejected|merchant',
    'approved>received|merchant',
    'approved>closed|merchant,system',
    'received>closed|merchant'
  ];
  v_actor text := private.current_actor_type();
  v_who text;
  v_user uuid;
  v_perms text[];
  v_row text;
begin
  if tg_op = 'INSERT' then
    if v_actor not in ('system', 'user', 'ai') then
      raise exception 'only the system, a signed-in member or the AI opens a return request' using errcode = 'CD113';
    end if;
    v_who := case v_actor when 'user' then 'merchant' else v_actor end;
    if new.requested_by_type <> v_who then
      raise exception 'a return is opened in the name of its actor' using errcode = 'CD113';
    end if;
    if new.status <> 'requested' or new.version <> 1 or new.outcome is not null or new.status_reason is not null or new.decided_by is not null or new.decided_at is not null
       or new.received_at is not null or new.closed_at is not null then
      raise exception 'a new return is requested, with no decision, outcome or reason' using errcode = 'CD113';
    end if;
    if v_who = 'merchant' then
      v_user := private.current_user_id();
      v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
      if v_perms is null or not ('refunds.approve' = any (v_perms)) then
        raise exception 'only a member with refunds.approve opens a return' using errcode = 'CD120';
      end if;
      new.requested_by := v_user;
    elsif new.requested_by is not null then
      raise exception 'only a merchant request names a person' using errcode = 'CD113';
    end if;
    -- The goods were delivered: until the delivery phase exists that is an order that is `completed`. The return window is the service's check.
    if private.return_order_status(new.shop_id, new.order_id) is distinct from 'completed' then
      raise exception 'a return is opened for a completed order' using errcode = 'CD113';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return new;
  end if;
  if v_actor not in ('system', 'user') then
    raise exception 'only the system or a signed-in member changes a return' using errcode = 'CD118';
  end if;
  v_who := case v_actor when 'user' then 'merchant' else 'system' end;
  if new.id <> old.id or new.shop_id <> old.shop_id or new.order_id <> old.order_id or new.requested_by_type <> old.requested_by_type
     or new.requested_by is distinct from old.requested_by or new.reason_code <> old.reason_code or new.idempotency_key <> old.idempotency_key or new.created_at <> old.created_at then
    raise exception 'the identity and the request of a return never change' using errcode = 'CD115';
  end if;
  if old.status in ('rejected', 'closed') then
    raise exception 'a finished return does not change' using errcode = 'CD116';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'the version must go up by one' using errcode = 'CD117';
  end if;
  if new.status = old.status then
    raise exception 'a return changes only with a move' using errcode = 'CD119';
  end if;
  select m into v_row from unnest(v_moves) m where split_part(m, '|', 1) = old.status || '>' || new.status;
  if v_row is null then
    raise exception 'invalid transition % to %', old.status, new.status using errcode = 'CD119';
  end if;
  if not (v_who = any (string_to_array(split_part(v_row, '|', 2), ','))) then
    raise exception 'the % move % to % is not allowed for this actor', v_who, old.status, new.status using errcode = 'CD119';
  end if;
  if v_who = 'merchant' then
    v_user := private.current_user_id();
    v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
    if v_perms is null or not ('refunds.approve' = any (v_perms)) then
      raise exception 'only a member with refunds.approve changes a return' using errcode = 'CD120';
    end if;
  end if;
  if new.status in ('approved', 'rejected') then
    new.decided_by := v_user;
    new.decided_at := now();
  elsif new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at then
    raise exception 'the decision is recorded by the trigger with the move' using errcode = 'CD121';
  end if;
  if new.status = 'rejected' then
    if nullif(btrim(coalesce(new.status_reason, '')), '') is null then
      raise exception 'a rejection needs a reason' using errcode = 'CD121';
    end if;
  elsif new.status_reason is distinct from old.status_reason then
    raise exception 'the reason is set with a rejection' using errcode = 'CD121';
  end if;
  if new.status = 'received' then
    new.received_at := now();
  end if;
  if new.status = 'closed' then
    if old.status = 'approved' and new.outcome is distinct from 'item_never_sent' then
      raise exception 'an approved return that is closed without the item has the outcome item_never_sent' using errcode = 'CD121';
    end if;
    if old.status = 'received' and new.outcome not in ('refund_requested', 'replacement_sent', 'no_remedy') then
      raise exception 'a received return is closed with a real outcome' using errcode = 'CD121';
    end if;
    new.closed_at := now();
  elsif new.outcome is not null then
    raise exception 'the outcome is set when the return is closed' using errcode = 'CD121';
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function private.returns_guard() from public;
create trigger returns_guard before insert or update on public.returns for each row execute function private.returns_guard();

-- Items are added while the return is only requested, for items of the same order, never more than were ordered. Definer: the caller may not read orders.
create function private.return_items_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_ret record;
  v_item record;
begin
  if new.shop_id is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD122';
  end if;
  select r.status, r.order_id into v_ret from public.returns r where r.shop_id = new.shop_id and r.id = new.return_id;
  if not found or v_ret.status <> 'requested' then
    raise exception 'items are added while the return is requested' using errcode = 'CD122';
  end if;
  select i.order_id, i.quantity into v_item from public.order_items i where i.shop_id = new.shop_id and i.id = new.order_item_id;
  if not found or v_item.order_id <> v_ret.order_id or new.quantity > v_item.quantity then
    raise exception 'a returned item is an item of the same order, at most as many as were ordered' using errcode = 'CD122';
  end if;
  return new;
end
$$;
revoke all on function private.return_items_guard() from public;
create trigger return_items_guard before insert on public.return_items for each row execute function private.return_items_guard();

create function private.return_items_no_change() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'returned items cannot be changed' using errcode = 'CD122';
end
$$;
revoke all on function private.return_items_no_change() from public;
create trigger return_items_no_update before update on public.return_items for each row execute function private.return_items_no_change();
create trigger return_items_no_truncate before truncate on public.return_items for each statement execute function private.return_items_no_change();

create function private.returns_log() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.return_events (shop_id, return_id, from_status, to_status, actor_type, actor_id)
    values (new.shop_id, new.id, null, new.status, private.current_actor_type(), private.current_user_id());
  elsif new.status <> old.status then
    insert into public.return_events (shop_id, return_id, from_status, to_status, actor_type, actor_id, reason)
    values (new.shop_id, new.id, old.status, new.status, private.current_actor_type(), private.current_user_id(), new.status_reason);
  end if;
  return null;
end
$$;
revoke all on function private.returns_log() from public;
create trigger returns_log after insert or update on public.returns for each row execute function private.returns_log();

create function private.return_events_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'return events are append only' using errcode = 'CD114';
end
$$;
revoke all on function private.return_events_guard() from public;
create trigger return_events_no_update before update on public.return_events for each row execute function private.return_events_guard();
create trigger return_events_no_truncate before truncate on public.return_events for each statement execute function private.return_events_guard();

-- ---------------------------------------------------------------- the payment trigger, replaced
-- Same function as migration 46 with exactly these changes: (a) `v_apply`: the refund trigger above is the only way to change `refunded_minor` or to make a
-- refund move, and it must be inside a trigger (depth above 1); (b) while applying, the move is the system's; (c) the refunded sum must equal the sum of
-- the completed refunds. Everything else is word for word as it was.
create or replace function private.payments_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Every move of docs/02 section 9 except the opening (which is the INSERT below), as from>to|methods|actors. Compared with
  -- shared/src/payments/states.ts by a test. The two actors are the merchant (a signed-in person) and the system (backend or worker).
  v_moves constant text[] := array[
    'pending>awaiting_review|manual_wallet|system',
    'pending>authorized|gateway_link|system',
    'pending>confirmed|cod,gateway_link|merchant,system',
    'pending>failed|gateway_link,manual_wallet|system',
    'pending>cancelled|cod,gateway_link,manual_wallet|merchant,system',
    'awaiting_review>confirmed|manual_wallet|merchant,system',
    'awaiting_review>failed|manual_wallet|merchant,system',
    'awaiting_review>cancelled|manual_wallet|merchant,system',
    'authorized>confirmed|gateway_link|system',
    'authorized>failed|gateway_link|system',
    'authorized>cancelled|gateway_link|system',
    'confirmed>partially_refunded|cod,gateway_link,manual_wallet|system',
    'confirmed>refunded|cod,gateway_link,manual_wallet|system',
    'partially_refunded>refunded|cod,gateway_link,manual_wallet|system'
  ];
  v_actor text := private.current_actor_type();
  v_who text;
  v_user uuid;
  v_perms text[];
  v_row text;
  v_parts text[];
  v_expected text;
  v_order record;
  v_proof_changed boolean;
  v_link_changed boolean;
  -- Set only by private.refunds_apply_to_payment (migration 47), which runs inside a trigger.
  v_apply boolean := coalesce(current_setting('app.refund_apply', true), '') = 'on' and pg_trigger_depth() > 1;
begin
  if tg_op = 'INSERT' then
    -- The opening: the code table says the system; a merchant's own request that accepts an order (approval) opens it too, and nothing else may.
    if v_actor not in ('system', 'user') then
      raise exception 'only the system or a signed-in member opens a payment' using errcode = 'CD091';
    end if;
    if new.status <> 'pending' or new.verification_level <> 'none' or new.version <> 1 or new.confirmed_by is not null or new.confirmed_at is not null
       or new.status_reason is not null or new.refunded_minor <> 0 or new.proof_received_at is not null or new.reference_claimed is not null
       or new.claimed_amount_minor is not null or new.claimed_paid_at is not null or new.proof_media_id is not null or new.proof_flags <> '[]'::jsonb then
      raise exception 'a new payment is pending, unverified, with no proof, no confirmation and no refund' using errcode = 'CD091';
    end if;
    select f.status, f.currency, f.total_minor into v_order from private.payment_order_facts(new.shop_id, new.order_id) f;
    if not found or v_order.status not in ('accepted', 'confirmed', 'fulfilling') or v_order.currency <> new.currency or v_order.total_minor <> new.amount_minor then
      raise exception 'a payment is opened for an accepted order, in its currency, for its full total' using errcode = 'CD091';
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE. 1. The proof picture is deleted with the customer's media (the foreign key sets the link to null), and nothing else changes.
  if new.proof_media_id is null and old.proof_media_id is not null
     and (to_jsonb(new) - 'proof_media_id' - 'updated_at') = (to_jsonb(old) - 'proof_media_id' - 'updated_at') then
    return new;
  end if;
  -- 2. Nothing changed: nothing to check.
  if (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return new;
  end if;
  -- 3. Only a person or the system changes a payment. The AI, and an actor that is not said, never do.
  if v_actor not in ('system', 'user') then
    raise exception 'only the system or a signed-in member changes a payment' using errcode = 'CD096';
  end if;
  v_who := case when v_apply then 'system' when v_actor = 'user' then 'merchant' else 'system' end;
  -- 4. Identity never changes.
  if new.id <> old.id or new.shop_id <> old.shop_id or new.order_id <> old.order_id or new.method_key <> old.method_key
     or new.provider_key is distinct from old.provider_key or new.integration_account_id is distinct from old.integration_account_id
     or new.amount_minor <> old.amount_minor or new.currency <> old.currency or new.idempotency_key <> old.idempotency_key or new.created_at <> old.created_at then
    raise exception 'the identity of a payment never changes' using errcode = 'CD093';
  end if;
  -- 5. A finished payment is closed. `confirmed` is not finished: it can still be refunded.
  if old.status in ('failed', 'cancelled', 'refunded') then
    raise exception 'a finished payment does not change' using errcode = 'CD094';
  end if;
  -- 6. Optimistic concurrency: every change adds exactly 1 to the version.
  if new.version <> old.version + 1 then
    raise exception 'the version must go up by one' using errcode = 'CD095';
  end if;
  -- 7. The refunded sum changes only when a refund is completed (migration 47) and must then equal the completed refunds.
  if new.refunded_minor <> old.refunded_minor and not v_apply then
    raise exception 'the refunded sum changes only when a refund is completed' using errcode = 'CD100';
  end if;
  if v_apply and new.refunded_minor <> (select coalesce(sum(r.amount_minor), 0) from public.refunds r where r.shop_id = new.shop_id and r.payment_id = new.id and r.status = 'completed') then
    raise exception 'the refunded sum must equal the completed refunds' using errcode = 'CD100';
  end if;
  -- 8. Evidence: the proof can change only while the payment waits (and may arrive together with the move to awaiting_review); the link, the provider
  --    id and the expiry only while it is pending and stays pending.
  v_proof_changed := new.reference_claimed is distinct from old.reference_claimed or new.claimed_amount_minor is distinct from old.claimed_amount_minor
    or new.claimed_paid_at is distinct from old.claimed_paid_at or new.proof_media_id is distinct from old.proof_media_id
    or new.proof_flags <> old.proof_flags or new.proof_received_at is distinct from old.proof_received_at;
  v_link_changed := new.payment_link_url is distinct from old.payment_link_url or new.external_payment_id is distinct from old.external_payment_id
    or new.expires_at is distinct from old.expires_at;
  if v_proof_changed and not (old.status in ('pending', 'awaiting_review') and new.status in ('pending', 'awaiting_review')) then
    raise exception 'the proof is frozen once the payment has moved on' using errcode = 'CD093';
  end if;
  if v_link_changed and not (old.status = 'pending' and new.status = 'pending') then
    raise exception 'the link, the provider id and the expiry are set while the payment is pending' using errcode = 'CD093';
  end if;
  -- 9. The status.
  if new.status <> old.status then
    select m into v_row from unnest(v_moves) m where split_part(m, '|', 1) = old.status || '>' || new.status;
    if v_row is null then
      raise exception 'invalid transition % to %', old.status, new.status using errcode = 'CD097';
    end if;
    v_parts := string_to_array(v_row, '|');
    if not (old.method_key = any (string_to_array(v_parts[2], ','))) or not (v_who = any (string_to_array(v_parts[3], ','))) then
      raise exception 'the % move % to % is not allowed for this method or this actor', v_who, old.status, new.status using errcode = 'CD097';
    end if;
    if (new.status in ('partially_refunded', 'refunded')) <> v_apply then
      raise exception 'a refund move is made only by the refund trigger, and the refund trigger makes no other move' using errcode = 'CD100';
    end if;
    if old.status = 'pending' and new.status = 'confirmed' and old.method_key = 'gateway_link' and v_who <> 'system' then
      raise exception 'a link payment is confirmed by the system after its own read of the provider' using errcode = 'CD097';
    end if;
    if v_who = 'merchant' then
      v_user := private.current_user_id();
      v_perms := case when v_user is null then null else private.member_permissions(new.shop_id, v_user) end;
      if v_perms is null or not ('payments.review' = any (v_perms) or (new.status = 'cancelled' and 'orders.cancel' = any (v_perms))) then
        raise exception 'only a member with payments.review changes a payment (orders.cancel may cancel)' using errcode = 'CD098';
      end if;
    end if;
    -- The verification level that the move allows. Proof of a customer never reaches a proof level.
    if new.status = 'awaiting_review' then
      if new.verification_level not in ('none', 'screenshot_checked') then
        raise exception 'a proof under review is unverified or screenshot checked' using errcode = 'CD099';
      end if;
    elsif new.status = 'authorized' then
      if new.verification_level <> 'provider_confirmed' then
        raise exception 'an authorization needs the provider' using errcode = 'CD099';
      end if;
    elsif new.status = 'confirmed' then
      v_expected := case
        when old.status = 'pending' and old.method_key = 'cod' then 'merchant_confirmed'
        when old.status = 'awaiting_review' and v_who = 'merchant' then 'merchant_confirmed'
        else 'provider_confirmed' end;
      if new.verification_level <> v_expected then
        raise exception 'this confirmation has level %', v_expected using errcode = 'CD099';
      end if;
      new.confirmed_at := now();
      new.confirmed_by := case when v_who = 'merchant' then v_user else null end;
    elsif new.status in ('partially_refunded', 'refunded') then
      -- A refund keeps the level and the reason of the payment it was made on.
      if new.verification_level <> old.verification_level or new.status_reason is distinct from old.status_reason then
        raise exception 'a refund keeps the level and the reason of the payment' using errcode = 'CD099';
      end if;
    else
      -- failed or cancelled: the level stays and a reason is needed.
      if new.verification_level <> old.verification_level then
        raise exception 'a failed or cancelled payment keeps its level' using errcode = 'CD099';
      end if;
      if nullif(btrim(coalesce(new.status_reason, '')), '') is null then
        raise exception 'a failure or a cancellation needs a reason' using errcode = 'CD101';
      end if;
    end if;
    if new.status in ('awaiting_review', 'authorized') and new.status_reason is distinct from old.status_reason then
      raise exception 'the reason is set with a failure or a cancellation' using errcode = 'CD101';
    end if;
  else
    -- 10. No move: the level, the reason and the confirmation never change by themselves. One exception: a new proof while under review may change the
    --     level between unverified and screenshot checked (the checks ran again on the new picture).
    if new.verification_level <> old.verification_level
       and not (old.status = 'awaiting_review' and v_proof_changed and new.verification_level in ('none', 'screenshot_checked')) then
      raise exception 'the verification level changes with a move' using errcode = 'CD099';
    end if;
    if new.status_reason is distinct from old.status_reason or new.confirmed_by is distinct from old.confirmed_by or new.confirmed_at is distinct from old.confirmed_at then
      raise exception 'the reason and the confirmation are set with the move' using errcode = 'CD101';
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function private.payments_guard() from public;

-- ---------------------------------------------------------------- rights and row security

alter table public.returns enable row level security;
alter table public.return_items enable row level security;
alter table public.refunds enable row level security;
alter table public.refund_events enable row level security;
alter table public.return_events enable row level security;

revoke all on public.returns, public.return_items, public.refunds, public.refund_events, public.return_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- No delete anywhere (the 7 year purge is a later phase). Decision, completion time and the identity have no update right: the triggers write them.
grant select, insert on public.refunds, public.returns, public.return_items to app_api, app_worker;
grant update (status, status_reason, external_refund_id, version) on public.refunds to app_api, app_worker;
grant update (status, status_reason, outcome, version) on public.returns to app_api, app_worker;
grant select on public.refund_events, public.return_events to app_api, app_worker;

create policy refunds_api_read on public.refunds for select to app_api
  using (shop_id = private.current_shop_id() and (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve', 'payments.read'] or current_setting('app.privacy_request', true) = 'on'));
create policy refunds_api_insert on public.refunds for insert to app_api
  with check (shop_id = private.current_shop_id() and coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve', 'payments.review']);
create policy refunds_api_update on public.refunds for update to app_api
  using (shop_id = private.current_shop_id() and 'refunds.approve' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])))
  with check (shop_id = private.current_shop_id());
create policy refunds_worker_read on public.refunds for select to app_worker using (shop_id = private.current_shop_id());
create policy refunds_worker_insert on public.refunds for insert to app_worker with check (shop_id = private.current_shop_id());
create policy refunds_worker_update on public.refunds for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

create policy returns_api_read on public.returns for select to app_api
  using (shop_id = private.current_shop_id() and (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve', 'orders.read'] or current_setting('app.privacy_request', true) = 'on'));
create policy returns_api_insert on public.returns for insert to app_api
  with check (shop_id = private.current_shop_id() and 'refunds.approve' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy returns_api_update on public.returns for update to app_api
  using (shop_id = private.current_shop_id() and 'refunds.approve' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])))
  with check (shop_id = private.current_shop_id());
create policy returns_worker_read on public.returns for select to app_worker using (shop_id = private.current_shop_id());
create policy returns_worker_insert on public.returns for insert to app_worker with check (shop_id = private.current_shop_id());
create policy returns_worker_update on public.returns for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

create policy return_items_api_read on public.return_items for select to app_api
  using (shop_id = private.current_shop_id() and (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve', 'orders.read'] or current_setting('app.privacy_request', true) = 'on'));
create policy return_items_api_insert on public.return_items for insert to app_api
  with check (shop_id = private.current_shop_id() and 'refunds.approve' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy return_items_worker_read on public.return_items for select to app_worker using (shop_id = private.current_shop_id());
create policy return_items_worker_insert on public.return_items for insert to app_worker with check (shop_id = private.current_shop_id());

create policy refund_events_api_read on public.refund_events for select to app_api
  using (shop_id = private.current_shop_id() and coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve', 'payments.read']);
create policy refund_events_worker_read on public.refund_events for select to app_worker using (shop_id = private.current_shop_id());
create policy return_events_api_read on public.return_events for select to app_api
  using (shop_id = private.current_shop_id() and coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve', 'orders.read']);
create policy return_events_worker_read on public.return_events for select to app_worker using (shop_id = private.current_shop_id());
