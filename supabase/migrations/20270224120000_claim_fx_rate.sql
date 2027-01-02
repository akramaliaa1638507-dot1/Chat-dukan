-- Phase 298: each fee payment claim keeps the PKR rate of the moment it was sent, so staff can check the amount later.
alter table public.subscription_payment_claims add column pkr_per_usd_micro bigint;

create function private.stamp_claim_fx_rate() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.pkr_per_usd_micro := (select per_usd_micro from private.ai_fx_rates where currency = 'PKR');
  return new;
end
$$;
revoke all on function private.stamp_claim_fx_rate() from public;
create trigger subscription_payment_claims_fx before insert on public.subscription_payment_claims
  for each row execute function private.stamp_claim_fx_rate();

-- The return type gains the rate, so the function is made again.
drop function private.admin_list_payment_claims();
create function private.admin_list_payment_claims()
returns table (id uuid, shop_id uuid, shop_name text, plan_code text, pack_code text, method text, reference text, amount_pkr integer, status text, note text, submitted_at timestamptz, pkr_per_usd_micro bigint)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  return query
    select c.id, c.shop_id, h.name::text, c.plan_code, c.pack_code, c.method, c.reference, c.amount_pkr, c.status, c.note, c.submitted_at, c.pkr_per_usd_micro
      from public.subscription_payment_claims c join public.shops h on h.id = c.shop_id
     order by (c.status = 'pending') desc, c.submitted_at desc limit 100;
end
$$;

revoke all on function private.admin_list_payment_claims() from public;
grant execute on function private.admin_list_payment_claims() to app_api;
