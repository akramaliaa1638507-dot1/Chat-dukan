-- Phase 121 (old name 39A, part 1; migration 50): READ-ONLY REPORTS for the merchant AI. Forward-only. Written without a database: NOT run yet.
-- The merchant AI (docs/05 section 8, level 0 "insights") must be able to read sales, payments, cash on delivery, refunds, returns and deliveries of ONE shop,
-- as numbers. The worker has no right on those tables for an AI run, and it should not get one: it gets six narrow functions instead.
-- Each function: takes no shop (it reads `private.current_shop_id()`, set by the job's transaction, never by a caller), refuses unless the transaction's actor is
-- 'ai', takes at most a number of days (1 to 366), returns ONLY grouped counts, sums and times (no id, no name, no address, no phone, no free text, no
-- reference of a customer or a payment), and changes nothing. Money stays in minor units with its currency. Granted to `app_worker` only.
-- Phase 122 registers the tools that call them. Draft orders are not sales and are left out.

create function private.ai_report_shop(p_days integer)
returns uuid
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.current_shop_id();
begin
  if v_shop is null or private.current_actor_type() <> 'ai' then
    raise exception 'an AI report needs an AI run in a shop' using errcode = '42501';
  end if;
  if p_days is null or p_days < 1 or p_days > 366 then
    raise exception 'the period is 1 to 366 days' using errcode = '22023';
  end if;
  return v_shop;
end $$;
revoke all on function private.ai_report_shop(integer) from public;

-- Orders of the period by currency and status (a recorded figure is shown with its state, docs/05 section 8.5).
create function private.ai_report_sales(p_days integer)
returns table (currency text, status text, order_count bigint, total_minor bigint)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(p_days);
begin
  return query
  select o.currency, o.status, count(*)::bigint, coalesce(sum(o.total_minor), 0)::bigint
  from public.orders o
  where o.shop_id = v_shop and o.status <> 'draft' and o.created_at >= now() - make_interval(days => p_days)
  group by o.currency, o.status
  order by o.currency, o.status;
end $$;
revoke all on function private.ai_report_sales(integer) from public;
grant execute on function private.ai_report_sales(integer) to app_worker;

-- Payments by currency, method and status. Payments still waiting for a decision are included whatever their age (the review backlog and its age).
create function private.ai_report_payments(p_days integer)
returns table (currency text, method_key text, status text, payment_count bigint, amount_minor bigint, oldest_created_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(p_days);
begin
  return query
  select p.currency, p.method_key, p.status, count(*)::bigint, coalesce(sum(p.amount_minor), 0)::bigint, min(p.created_at)
  from public.payments p
  where p.shop_id = v_shop and (p.created_at >= now() - make_interval(days => p_days) or p.status in ('pending', 'awaiting_review', 'authorized'))
  group by p.currency, p.method_key, p.status
  order by p.currency, p.method_key, p.status;
end $$;
revoke all on function private.ai_report_payments(integer) from public;
grant execute on function private.ai_report_payments(integer) to app_worker;

-- Cash on delivery that is not yet in the shop's hands: collected by a rider or a courier but not settled, and cash still out on the road. No period.
create function private.ai_report_cod_cash()
returns table (currency text, unsettled_count bigint, unsettled_collected_minor bigint, oldest_unsettled_delivered_at timestamptz, on_the_way_count bigint, on_the_way_due_minor bigint)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  -- No period for this report; 1 is only a valid value for the guard.
  v_shop uuid := private.ai_report_shop(1);
begin
  return query
  select d.currency,
    count(*) filter (where d.status = 'delivered' and d.cod_settled_at is null)::bigint,
    coalesce(sum(d.cod_collected_minor) filter (where d.status = 'delivered' and d.cod_settled_at is null), 0)::bigint,
    min(d.updated_at) filter (where d.status = 'delivered' and d.cod_settled_at is null),
    count(*) filter (where d.status in ('requested', 'assigned', 'picked_up', 'in_transit'))::bigint,
    coalesce(sum(d.cod_amount_minor) filter (where d.status in ('requested', 'assigned', 'picked_up', 'in_transit')), 0)::bigint
  from public.deliveries d
  where d.shop_id = v_shop and d.cod_amount_minor is not null
  group by d.currency
  order by d.currency;
end $$;
revoke all on function private.ai_report_cod_cash() from public;
grant execute on function private.ai_report_cod_cash() to app_worker;

-- Refunds of the period by currency, status and reason.
create function private.ai_report_refunds(p_days integer)
returns table (currency text, status text, reason_code text, refund_count bigint, amount_minor bigint)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(p_days);
begin
  return query
  select r.currency, r.status, r.reason_code, count(*)::bigint, coalesce(sum(r.amount_minor), 0)::bigint
  from public.refunds r
  where r.shop_id = v_shop and r.created_at >= now() - make_interval(days => p_days)
  group by r.currency, r.status, r.reason_code
  order by r.currency, r.status, r.reason_code;
end $$;
revoke all on function private.ai_report_refunds(integer) from public;
grant execute on function private.ai_report_refunds(integer) to app_worker;

-- Returns of the period by status and reason.
create function private.ai_report_returns(p_days integer)
returns table (status text, reason_code text, return_count bigint)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(p_days);
begin
  return query
  select r.status, r.reason_code, count(*)::bigint
  from public.returns r
  where r.shop_id = v_shop and r.created_at >= now() - make_interval(days => p_days)
  group by r.status, r.reason_code
  order by r.status, r.reason_code;
end $$;
revoke all on function private.ai_report_returns(integer) from public;
grant execute on function private.ai_report_returns(integer) to app_worker;

-- Deliveries of the period by method and status: how many, how long a finished one took, the oldest one still open, the failed attempts.
create function private.ai_report_deliveries(p_days integer)
returns table (method text, status text, delivery_count bigint, avg_hours_to_delivered numeric, oldest_open_created_at timestamptz, failed_attempts bigint)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(p_days);
begin
  return query
  select d.method, d.status, count(*)::bigint,
    round((avg(extract(epoch from (d.updated_at - d.created_at)) / 3600) filter (where d.status = 'delivered'))::numeric, 1),
    min(d.created_at) filter (where d.status in ('requested', 'assigned', 'picked_up', 'in_transit')),
    coalesce(sum(d.attempts), 0)::bigint
  from public.deliveries d
  where d.shop_id = v_shop and (d.created_at >= now() - make_interval(days => p_days) or d.status in ('requested', 'assigned', 'picked_up', 'in_transit'))
  group by d.method, d.status
  order by d.method, d.status;
end $$;
revoke all on function private.ai_report_deliveries(integer) from public;
grant execute on function private.ai_report_deliveries(integer) to app_worker;
