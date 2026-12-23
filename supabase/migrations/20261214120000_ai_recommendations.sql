-- Phase 123 (old name 39A, part 3; migration 51): REFUND RECOMMENDATIONS of the merchant AI (docs/05 section 8.5, draft, level 1). Forward-only. Written without a database: NOT run yet.
-- The AI may look at the money records and PREPARE a refund case. It never decides and never moves money: a recommendation is a row a person reads. No refund row is made,
-- no payment changes, nobody is told. The amounts are computed HERE, by the database, from the payment and its refunds; the model supplies only a reason code, a
-- confidence word and a short advisory text. The table has NO insert or update right for any application role (delete only for the privacy erase of a customer, below): the only way in is the function below, run
-- by an AI run of the shop (granted to `app_worker` only). A person reads it with `refunds.approve` or `payments.read` (like refunds). Dismissing and converting
-- a recommendation (a human route and a screen) come with phase 124.
-- SQLSTATE: CD135 the payment is not confirmed, CD136 nothing is left to refund, CD137 the agent or the run is not of this shop, P0002 no such payment, 42501 not an AI run.

create table public.ai_recommendations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  run_id uuid not null references public.ai_agent_runs (id) on delete cascade,
  kind text not null check (kind in ('refund', 'payment_hint', 'restock', 'other')),
  order_id uuid,
  payment_id uuid,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- What the backend computed at the moment of the recommendation: the most that can still be refunded, and the amount it suggests (all of it; a person edits).
  max_refundable_minor bigint not null check (max_refundable_minor > 0),
  suggested_amount_minor bigint not null check (suggested_amount_minor > 0 and suggested_amount_minor <= max_refundable_minor),
  reason_code text not null check (reason_code in ('customer_returned_item', 'item_damaged', 'wrong_item', 'item_not_delivered', 'order_cancelled_after_payment', 'paid_twice', 'overpaid', 'price_dispute', 'goodwill', 'other')),
  -- Ids of the records the recommendation rests on; never a name, a contact or a message.
  evidence jsonb not null default '{}'::jsonb check (jsonb_typeof(evidence) = 'object' and pg_column_size(evidence) <= 1024),
  confidence text not null check (confidence in ('low', 'medium', 'high')),
  -- Advisory text written by the model. Shown to a person as "the assistant says"; never used by the backend to decide anything.
  rationale text not null check (char_length(rationale) between 1 and 500),
  status text not null default 'open' check (status in ('open', 'dismissed', 'converted', 'expired')),
  converted_to_id uuid,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_recommendations_refund_has_payment check (kind <> 'refund' or (order_id is not null and payment_id is not null)),
  constraint ai_recommendations_converted_pair check ((status = 'converted') = (converted_to_id is not null)),
  constraint ai_recommendations_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id),
  constraint ai_recommendations_payment_fk foreign key (shop_id, payment_id) references public.payments (shop_id, id)
);
-- Supabase gives new tables rights to every role by default: take them all away first, then grant only what is needed below.
revoke all on public.ai_recommendations from public, anon, authenticated, app_api, app_worker, app_platform_ai;
-- One open refund recommendation per payment: a retried or repeated run finds the one that exists.
create unique index ai_recommendations_one_open_refund on public.ai_recommendations (shop_id, payment_id) where kind = 'refund' and status = 'open';
create index ai_recommendations_shop_status_idx on public.ai_recommendations (shop_id, status, created_at desc);

alter table public.ai_recommendations enable row level security;
create policy ai_recommendations_api_read on public.ai_recommendations for select to app_api
  using (shop_id = private.current_shop_id() and (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve', 'payments.read'] or current_setting('app.privacy_request', true) = 'on'));
grant select on public.ai_recommendations to app_api;
-- The privacy export and erase of a customer's data (phase 123, handler `ai_recommendations`) run in a job transaction with `app.privacy_request` on. Nothing else reads or deletes as the worker.
create policy ai_recommendations_privacy_read on public.ai_recommendations for select to app_worker
  using (shop_id = private.current_shop_id() and current_setting('app.privacy_request', true) = 'on');
create policy ai_recommendations_privacy_delete on public.ai_recommendations for delete to app_worker
  using (shop_id = private.current_shop_id() and current_setting('app.privacy_request', true) = 'on');
grant select, delete on public.ai_recommendations to app_worker;

-- 1. The candidates: confirmed payments of the period that still have something to refund AND a sign that a refund may be due (the order was cancelled, the delivery
-- failed, came back or was cancelled, or a return is open). Ids and amounts only: payment and order ids, the order number, states, amounts. At most 20, newest first.
create function private.ai_refund_candidates(p_days integer)
returns table (payment_id uuid, order_id uuid, order_number bigint, currency text, payment_amount_minor bigint, refundable_minor bigint, order_status text, delivery_status text, return_status text, has_open_refund boolean, has_open_recommendation boolean)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(p_days);
begin
  return query
  select p.id, o.id, o.order_number, p.currency, p.amount_minor,
    (p.amount_minor - p.refunded_minor - coalesce((select sum(r.amount_minor) from public.refunds r where r.shop_id = v_shop and r.payment_id = p.id and r.status in ('requested', 'approved', 'processing')), 0))::bigint,
    o.status, d.status, rt.status,
    exists (select 1 from public.refunds r where r.shop_id = v_shop and r.payment_id = p.id and r.status in ('requested', 'approved', 'processing')),
    exists (select 1 from public.ai_recommendations a where a.shop_id = v_shop and a.payment_id = p.id and a.kind = 'refund' and a.status = 'open')
  from public.payments p
  join public.orders o on o.shop_id = p.shop_id and o.id = p.order_id
  left join lateral (select x.status from public.deliveries x where x.shop_id = p.shop_id and x.order_id = p.order_id order by x.created_at desc limit 1) d on true
  left join lateral (select y.status from public.returns y where y.shop_id = p.shop_id and y.order_id = p.order_id order by y.created_at desc limit 1) rt on true
  where p.shop_id = v_shop and p.status in ('confirmed', 'partially_refunded') and p.created_at >= now() - make_interval(days => p_days)
    and p.amount_minor - p.refunded_minor - coalesce((select sum(r.amount_minor) from public.refunds r where r.shop_id = v_shop and r.payment_id = p.id and r.status in ('requested', 'approved', 'processing')), 0) > 0
    and (o.status = 'cancelled' or d.status in ('failed', 'returned', 'cancelled') or rt.status in ('requested', 'approved', 'received'))
  order by p.created_at desc, p.id
  limit 20;
end $$;
revoke all on function private.ai_refund_candidates(integer) from public;
grant execute on function private.ai_refund_candidates(integer) to app_worker;

-- 2. The recommendation. The amounts are computed here; the caller gives a reason code, a confidence word and advisory text. Repeating it for the same payment
-- returns the recommendation that is open (created = false). The agent and the run must belong to the shop of the run.
create function private.ai_recommend_refund(p_payment_id uuid, p_reason_code text, p_confidence text, p_rationale text, p_agent_id uuid, p_run_id uuid)
returns table (recommendation_id uuid, created boolean, currency text, max_refundable_minor bigint, suggested_amount_minor bigint)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
  v_pay public.payments%rowtype;
  v_max bigint;
  v_id uuid;
  v_evidence jsonb;
  v_existing public.ai_recommendations%rowtype;
begin
  if not exists (select 1 from public.ai_agents a where a.id = p_agent_id and a.shop_id = v_shop)
     or not exists (select 1 from public.ai_agent_runs r where r.id = p_run_id and r.shop_id = v_shop and r.agent_id = p_agent_id) then
    raise exception 'the agent or the run is not of this shop' using errcode = 'CD137';
  end if;
  select * into v_pay from public.payments p where p.shop_id = v_shop and p.id = p_payment_id;
  if not found then
    raise exception 'no such payment' using errcode = 'P0002';
  end if;
  if v_pay.status not in ('confirmed', 'partially_refunded') then
    raise exception 'only a confirmed payment can be recommended for a refund' using errcode = 'CD135';
  end if;
  v_max := v_pay.amount_minor - v_pay.refunded_minor
    - coalesce((select sum(r.amount_minor) from public.refunds r where r.shop_id = v_shop and r.payment_id = v_pay.id and r.status in ('requested', 'approved', 'processing')), 0);
  if v_max <= 0 then
    raise exception 'nothing is left to refund on this payment' using errcode = 'CD136';
  end if;
  select * into v_existing from public.ai_recommendations a where a.shop_id = v_shop and a.payment_id = v_pay.id and a.kind = 'refund' and a.status = 'open';
  if found then
    return query select v_existing.id, false, v_existing.currency, v_existing.max_refundable_minor, v_existing.suggested_amount_minor;
    return;
  end if;
  v_evidence := jsonb_build_object('order_id', v_pay.order_id, 'payment_id', v_pay.id,
    'delivery_id', (select x.id from public.deliveries x where x.shop_id = v_shop and x.order_id = v_pay.order_id order by x.created_at desc limit 1),
    'return_id', (select y.id from public.returns y where y.shop_id = v_shop and y.order_id = v_pay.order_id order by y.created_at desc limit 1));
  insert into public.ai_recommendations (shop_id, agent_id, run_id, kind, order_id, payment_id, currency, max_refundable_minor, suggested_amount_minor, reason_code, evidence, confidence, rationale)
  values (v_shop, p_agent_id, p_run_id, 'refund', v_pay.order_id, v_pay.id, v_pay.currency, v_max, v_max, p_reason_code, v_evidence, p_confidence, p_rationale)
  returning id into v_id;
  return query select v_id, true, v_pay.currency, v_max, v_max;
end $$;
revoke all on function private.ai_recommend_refund(uuid, text, text, text, uuid, uuid) from public;
grant execute on function private.ai_recommend_refund(uuid, text, text, text, uuid, uuid) to app_worker;
