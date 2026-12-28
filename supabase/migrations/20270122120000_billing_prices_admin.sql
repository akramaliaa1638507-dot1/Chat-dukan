-- Phase 235, migration 90: admin maps provider prices to plans; the shop API reads which plans can be bought. Forward-only. NOT run yet.
alter table public.billing_admin_changes drop constraint billing_admin_changes_action_check;
alter table public.billing_admin_changes add constraint billing_admin_changes_action_check check (action in ('plan', 'subscription', 'override', 'price'));
-- One price per plan and provider, so a checkout never has to guess.
alter table public.billing_plan_prices add constraint billing_plan_prices_one_per_plan unique (provider, plan_code);

create function private.billing_offers(p_provider text)
returns table (plan_code text, name text, limits jsonb, price_ref text)
language sql security definer stable
set search_path = ''
as $$
  select p.code, p.name, p.limits, pp.price_ref from public.billing_plan_prices pp join public.plans p on p.code = pp.plan_code
   where pp.provider = p_provider and p.active order by p.code
$$;

create function private.admin_list_prices()
returns table (provider text, price_ref text, plan_code text)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  return query select pp.provider, pp.price_ref, pp.plan_code from public.billing_plan_prices pp order by pp.provider, pp.plan_code limit 200;
end
$$;

-- p_price null removes the price of the plan.
create function private.admin_set_price(p_provider text, p_plan text, p_price text, p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  if not exists (select 1 from public.plans where code = p_plan) then
    raise exception 'no such plan' using errcode = 'CD071';
  end if;
  delete from public.billing_plan_prices where provider = p_provider and plan_code = p_plan;
  if p_price is not null then
    if exists (select 1 from public.billing_plan_prices where provider = p_provider and price_ref = p_price) then
      raise exception 'this price is already used by another plan' using errcode = 'CD067';
    end if;
    insert into public.billing_plan_prices (provider, price_ref, plan_code) values (p_provider, p_price, p_plan);
  end if;
  perform private.billing_admin_log('price', p_plan, jsonb_build_object('provider', p_provider, 'price_ref', p_price), p_reason);
end
$$;

revoke all on function private.billing_offers(text) from public;
revoke all on function private.admin_list_prices() from public;
revoke all on function private.admin_set_price(text, text, text, text) from public;
grant execute on function private.billing_offers(text) to app_api;
grant execute on function private.admin_list_prices() to app_api;
grant execute on function private.admin_set_price(text, text, text, text) to app_api;
