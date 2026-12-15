-- Phase 104 (old name 36 part 2), migration 46: the PAYMENT tables and the payment state machine trigger. Forward-only. Written without a database: NOT run.
-- docs/01 section 9, docs/02 section 9; the rules as code are `shared/src/payments/states.ts` and `checks.ts` (phase 103). What it does:
--   1. payments, payment_events (tenant tables, row level security, tenant-consistent foreign keys).
--   2. The state machine as a trigger (second line of defense behind the service of phase 105): only the moves of the table, with the methods and the actors
--      the table allows; a finished payment never changes; the AI and an unknown actor never change anything; a merchant needs `payments.review`
--      (or `orders.cancel` to cancel); the verification level is the one the move allows; `confirmed` is possible ONLY with `provider_confirmed` or
--      `merchant_confirmed` (also a table check); the proof of a customer can be recorded but never confirms; confirmation columns are written by the trigger.
--   3. `payment_events` is written ONLY by a trigger (append only; no backend role can insert, update or delete a row).
--   4. Only one live payment per order (pending, awaiting review, authorized, confirmed, partly refunded).
-- Honest limits: the trigger cannot see the FACTS the code of phase 103 checks (cash really collected, the provider's own answer, the layered proof checks);
-- the service of phase 105 checks them and only then writes. The refund moves are in the table but REFUSED here (CD100): the refunds table and its
-- "approved refund" rule arrive in phase 110, which replaces the trigger function.
-- Deviations from docs/01 (decided here, listed in the phase report): the two unique keys on the provider's ids are PER SHOP (a global key would tell one
-- shop that another shop used an id); a payment is opened for the FULL order total only (an advance payment of part of an order is a later extension).
-- Error codes: CD091 opening rules, CD092 events append only, CD093 identity or frozen evidence, CD094 finished payment, CD095 version, CD096 AI or unknown
-- actor, CD097 invalid move or method or actor, CD098 permission, CD099 wrong verification level, CD100 refund moves not yet, CD101 reason or confirmation set by hand.

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  method_key text not null check (method_key in ('cod', 'gateway_link', 'manual_wallet')),
  provider_key text check (provider_key is null or provider_key ~ '^[a-z][a-z0-9_]{1,31}$'),
  integration_account_id uuid,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check (status in ('pending', 'awaiting_review', 'authorized', 'confirmed', 'failed', 'cancelled', 'partially_refunded', 'refunded')),
  verification_level text not null default 'none' check (verification_level in ('none', 'screenshot_checked', 'provider_confirmed', 'merchant_confirmed')),
  external_payment_id text check (external_payment_id is null or char_length(external_payment_id) between 1 and 200),
  payment_link_url text check (payment_link_url is null or (payment_link_url ~ '^https://' and char_length(payment_link_url) <= 2000)),
  -- What the customer CLAIMS (a transaction id of a wallet or bank). Letters, digits and . _ - only, so no sentence or name with spaces can be hidden in it. Never proof by itself.
  reference_claimed text check (reference_claimed is null or reference_claimed ~ '^[A-Za-z0-9._-]{4,64}$'),
  claimed_amount_minor bigint check (claimed_amount_minor is null or claimed_amount_minor >= 0),
  claimed_paid_at timestamptz,
  -- The picture the customer sent. It is a file of the chat media: erasing the customer's media removes it and this link becomes null.
  proof_media_id uuid,
  -- The flags of `screenshotChecks` (shared/src/payments/checks.ts). A list of known words only.
  proof_flags jsonb not null default '[]'::jsonb check (jsonb_typeof(proof_flags) = 'array' and pg_column_size(proof_flags) <= 1024
    and proof_flags <@ '["amount_missing","amount_mismatch","currency_mismatch","transaction_id_missing","duplicate_transaction_id","time_missing","outside_time_window","sender_mismatch","low_confidence"]'::jsonb),
  proof_received_at timestamptz,
  status_reason text check (status_reason is null or char_length(status_reason) between 1 and 500),
  refunded_minor bigint not null default 0 check (refunded_minor >= 0),
  confirmed_by uuid references public.profiles (user_id),
  confirmed_at timestamptz,
  expires_at timestamptz,
  version integer not null default 1 check (version >= 1),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A customer reference or screenshot alone can never confirm (docs/01 section 9).
  constraint payments_confirmed_needs_proof check (status not in ('confirmed', 'partially_refunded', 'refunded') or verification_level in ('provider_confirmed', 'merchant_confirmed')),
  constraint payments_confirmed_time check ((status in ('confirmed', 'partially_refunded', 'refunded')) = (confirmed_at is not null)),
  constraint payments_confirmed_by_needs_time check (confirmed_by is null or confirmed_at is not null),
  constraint payments_reason_for_end check (status not in ('failed', 'cancelled') or status_reason is not null),
  constraint payments_review_has_proof check (status <> 'awaiting_review' or proof_received_at is not null),
  constraint payments_review_only_manual check (status <> 'awaiting_review' or method_key = 'manual_wallet'),
  constraint payments_authorized_only_link check (status <> 'authorized' or method_key = 'gateway_link'),
  constraint payments_refund_sum check (
    (status = 'refunded' and refunded_minor = amount_minor)
    or (status = 'partially_refunded' and refunded_minor > 0 and refunded_minor < amount_minor)
    or (status not in ('refunded', 'partially_refunded') and refunded_minor = 0)),
  constraint payments_link_only_gateway check ((payment_link_url is null and integration_account_id is null) or method_key = 'gateway_link'),
  constraint payments_reference_only_manual check (reference_claimed is null or method_key = 'manual_wallet'),
  constraint payments_shop_id_id_key unique (shop_id, id),
  constraint payments_idempotency_key unique (shop_id, idempotency_key),
  constraint payments_external_key unique (shop_id, provider_key, external_payment_id),
  constraint payments_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id),
  constraint payments_account_fk foreign key (shop_id, integration_account_id) references public.integration_accounts (shop_id, id),
  constraint payments_proof_fk foreign key (shop_id, proof_media_id) references public.message_media (shop_id, id) on delete set null (proof_media_id)
);
-- One live payment per order: a second payment can start only after the first one failed, was cancelled or was refunded.
create unique index payments_one_live_per_order on public.payments (shop_id, order_id) where status in ('pending', 'awaiting_review', 'authorized', 'confirmed', 'partially_refunded');
create index payments_by_order on public.payments (shop_id, order_id);
create index payments_by_status on public.payments (shop_id, status, created_at desc);
-- The expiry sweep (phase 105) reads across shops, oldest first.
create index payments_expiring on public.payments (expires_at) where expires_at is not null and status in ('pending', 'awaiting_review', 'authorized');
-- The duplicate transaction id check: "was this id seen anywhere in this shop" (not unique: a duplicate still reaches the merchant, flagged).
create index payments_by_reference on public.payments (shop_id, lower(reference_claimed)) where reference_claimed is not null;

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  payment_id uuid not null,
  from_status text check (from_status is null or from_status in ('pending', 'awaiting_review', 'authorized', 'confirmed', 'failed', 'cancelled', 'partially_refunded', 'refunded')),
  to_status text not null check (to_status in ('pending', 'awaiting_review', 'authorized', 'confirmed', 'failed', 'cancelled', 'partially_refunded', 'refunded')),
  verification_level text not null check (verification_level in ('none', 'screenshot_checked', 'provider_confirmed', 'merchant_confirmed')),
  actor_type text not null check (actor_type in ('user', 'system')),
  actor_id uuid,
  reason text check (reason is null or char_length(reason) <= 500),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 2048),
  created_at timestamptz not null default now(),
  constraint payment_events_payment_fk foreign key (shop_id, payment_id) references public.payments (shop_id, id) on delete cascade
);
create index payment_events_by_payment on public.payment_events (shop_id, payment_id, created_at);

-- ---------------------------------------------------------------- what the trigger may know about the order

-- The trigger runs as the caller, and a caller with `payments.review` may not read orders. This function answers three facts about ONE order of the
-- shop of the transaction and nothing else.
create function private.payment_order_facts(p_shop uuid, p_order uuid) returns table (status text, currency text, total_minor bigint)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD091';
  end if;
  return query select o.status, o.currency, o.total_minor from public.orders o where o.shop_id = p_shop and o.id = p_order;
end
$$;
revoke all on function private.payment_order_facts(uuid, uuid) from public;
grant execute on function private.payment_order_facts(uuid, uuid) to app_api, app_worker;

-- ---------------------------------------------------------------- the state machine trigger

create function private.payments_guard() returns trigger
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
  v_who := case v_actor when 'user' then 'merchant' else 'system' end;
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
  -- 7. The refunded sum is written by the refund phase only (110), never here.
  if new.refunded_minor <> old.refunded_minor then
    raise exception 'refunds are not possible yet' using errcode = 'CD100';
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
    if new.status in ('partially_refunded', 'refunded') then
      raise exception 'refund moves wait for the refunds table (phase 110)' using errcode = 'CD100';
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
create trigger payments_guard before insert or update on public.payments for each row execute function private.payments_guard();

-- The history: one event for the opening and one for every change of status. Written by this trigger only (definer), so no backend role needs INSERT.
create function private.payments_log() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.payment_events (shop_id, payment_id, from_status, to_status, verification_level, actor_type, actor_id, metadata)
    values (new.shop_id, new.id, null, new.status, new.verification_level, private.current_actor_type(), private.current_user_id(), jsonb_build_object('method', new.method_key));
  elsif new.status <> old.status then
    insert into public.payment_events (shop_id, payment_id, from_status, to_status, verification_level, actor_type, actor_id, reason)
    values (new.shop_id, new.id, old.status, new.status, new.verification_level, private.current_actor_type(), private.current_user_id(), new.status_reason);
  end if;
  return null;
end
$$;
revoke all on function private.payments_log() from public;
create trigger payments_log after insert or update on public.payments for each row execute function private.payments_log();

create function private.payment_events_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'payment events are append only' using errcode = 'CD092';
end
$$;
revoke all on function private.payment_events_guard() from public;
create trigger payment_events_no_update before update on public.payment_events for each row execute function private.payment_events_guard();
create trigger payment_events_no_truncate before truncate on public.payment_events for each statement execute function private.payment_events_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.payments enable row level security;
alter table public.payment_events enable row level security;

revoke all on public.payments, public.payment_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- Payments: read, open, and change only the columns below. No delete (the 7 year purge is a later phase). The confirmation (who, when), the refunded sum,
-- the identity and `updated_at` have no update right: the trigger writes the first two and the refund phase the second.
grant select, insert on public.payments to app_api, app_worker;
grant update (status, verification_level, external_payment_id, payment_link_url, reference_claimed, claimed_amount_minor, claimed_paid_at, proof_media_id, proof_flags, proof_received_at, status_reason, expires_at, version)
  on public.payments to app_api, app_worker;
grant select on public.payment_events to app_api, app_worker;

create policy payments_api_read on public.payments for select to app_api
  using (shop_id = private.current_shop_id() and ('payments.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])) or current_setting('app.privacy_request', true) = 'on'));
create policy payments_api_insert on public.payments for insert to app_api
  with check (shop_id = private.current_shop_id() and coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['orders.create', 'orders.approve', 'payments.review']);
create policy payments_api_update on public.payments for update to app_api
  using (shop_id = private.current_shop_id() and coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['payments.review', 'orders.cancel'])
  with check (shop_id = private.current_shop_id());
create policy payments_worker_read on public.payments for select to app_worker using (shop_id = private.current_shop_id());
create policy payments_worker_insert on public.payments for insert to app_worker with check (shop_id = private.current_shop_id());
create policy payments_worker_update on public.payments for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

create policy payment_events_api_read on public.payment_events for select to app_api
  using (shop_id = private.current_shop_id() and 'payments.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy payment_events_worker_read on public.payment_events for select to app_worker using (shop_id = private.current_shop_id());
