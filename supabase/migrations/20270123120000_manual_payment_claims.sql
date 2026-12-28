-- Phase 238, migration 91: a shop pays our fee by EasyPaisa, JazzCash or bank and platform staff approve it. Forward-only. NOT run yet.
create table public.subscription_payment_claims (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  plan_code text not null references public.plans (code),
  method text not null check (method in ('easypaisa', 'jazzcash', 'bank')),
  reference text not null check (reference ~ '^[A-Za-z0-9-]{4,60}$'), -- the transaction id, never an account number
  amount_pkr integer not null check (amount_pkr between 1 and 100000000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note text check (char_length(note) between 1 and 300), -- why staff decided; the shop can read it
  submitted_by uuid references auth.users (id) on delete set null,
  submitted_at timestamptz not null default clock_timestamp(),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz
);
-- One open claim per shop, and one payment can be claimed only once.
create unique index subscription_payment_claims_one_pending on public.subscription_payment_claims (shop_id) where status = 'pending';
create unique index subscription_payment_claims_reference on public.subscription_payment_claims (method, lower(reference)) where status <> 'rejected';
create index subscription_payment_claims_shop_idx on public.subscription_payment_claims (shop_id, submitted_at desc);
alter table public.subscription_payment_claims enable row level security;
revoke all on public.subscription_payment_claims from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select on public.subscription_payment_claims to app_api;
create policy subscription_payment_claims_read on public.subscription_payment_claims for select to app_api using (shop_id = private.current_shop_id());

-- The API checks billing.manage; this function only accepts the shop of the running transaction.
create function private.submit_payment_claim(p_shop uuid, p_plan text, p_method text, p_reference text, p_amount integer)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD070';
  end if;
  if not exists (select 1 from public.plans where code = p_plan and active and code <> 'trial') then
    raise exception 'this plan cannot be bought' using errcode = 'CD067';
  end if;
  if exists (select 1 from public.subscriptions where shop_id = p_shop and provider_subscription_ref is not null and status not in ('canceled', 'expired')) then
    raise exception 'an online subscription is running' using errcode = 'CD067';
  end if;
  insert into public.subscription_payment_claims (shop_id, plan_code, method, reference, amount_pkr, submitted_by)
    values (p_shop, p_plan, p_method, p_reference, p_amount, private.current_user_id());
end
$$;

create function private.admin_list_payment_claims()
returns table (id uuid, shop_id uuid, shop_name text, plan_code text, method text, reference text, amount_pkr integer, status text, note text, submitted_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  return query
    select c.id, c.shop_id, h.name::text, c.plan_code, c.method, c.reference, c.amount_pkr, c.status, c.note, c.submitted_at
      from public.subscription_payment_claims c join public.shops h on h.id = c.shop_id
     order by (c.status = 'pending') desc, c.submitted_at desc limit 100;
end
$$;

-- Approve gives 30 days. Paying early for the same plan adds 30 days to the old end; counters restart at approval.
create function private.admin_decide_payment_claim(p_claim uuid, p_approve boolean, p_note text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_claim public.subscription_payment_claims%rowtype;
  v_sub public.subscriptions%rowtype;
  v_from timestamptz := clock_timestamp();
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  select * into v_claim from public.subscription_payment_claims where id = p_claim and status = 'pending' for update;
  if not found then
    raise exception 'no open claim with this id' using errcode = 'CD071';
  end if;
  update public.subscription_payment_claims set status = case when p_approve then 'approved' else 'rejected' end,
    note = btrim(p_note), decided_by = private.current_user_id(), decided_at = clock_timestamp() where id = p_claim;
  if p_approve then
    select * into v_sub from public.subscriptions where shop_id = v_claim.shop_id;
    if found and v_sub.provider_subscription_ref is not null and v_sub.status not in ('canceled', 'expired') then
      raise exception 'an online subscription is running' using errcode = 'CD067';
    end if;
    if found and v_sub.plan_code = v_claim.plan_code and v_sub.status = 'active' and v_sub.current_period_end > v_from then
      v_from := v_sub.current_period_end;
    end if;
    insert into public.subscriptions (shop_id, plan_code, status, current_period_start, current_period_end)
      values (v_claim.shop_id, v_claim.plan_code, 'active', clock_timestamp(), v_from + interval '30 days')
      on conflict (shop_id) do update set plan_code = excluded.plan_code, status = 'active', current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end, grace_until = null, provider = null, provider_subscription_ref = null,
        provider_event_at = null, version = public.subscriptions.version + 1;
  end if;
  perform private.billing_admin_log('subscription', v_claim.shop_id::text, jsonb_build_object('claim', p_claim, 'approved', p_approve, 'plan_code', v_claim.plan_code), p_note);
end
$$;

revoke all on function private.submit_payment_claim(uuid, text, text, text, integer) from public;
revoke all on function private.admin_list_payment_claims() from public;
revoke all on function private.admin_decide_payment_claim(uuid, boolean, text) from public;
grant execute on function private.submit_payment_claim(uuid, text, text, text, integer) to app_api;
grant execute on function private.admin_list_payment_claims() to app_api;
grant execute on function private.admin_decide_payment_claim(uuid, boolean, text) to app_api;
