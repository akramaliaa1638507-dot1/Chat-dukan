-- Phase 277, migration 113: CashFlow permissions, products per plan ("CashFlow only"), and who may read the ledger.
-- One subscription system (owner, 2026-12-30). A plan includes BOTH products unless it says otherwise, so no existing plan changes.
alter table public.plans add column products text[] not null default '{chatdukan,cashflow}'
  check (cardinality(products) between 1 and 2 and products <@ '{chatdukan,cashflow}'::text[]);

-- Not for sale until the owner sets a price and limits and switches it on.
insert into public.plans (code, name, limits, trial_days, active, products) values
  ('cashflow_only', 'CashFlow only', '{}', 0, false, '{cashflow}')
on conflict (code) do nothing;

insert into public.permissions (key, description) values
  ('cashflow.read', 'See the CashFlow books'),
  ('cashflow.write', 'Record expenses, invoices and other CashFlow entries'),
  ('cashflow.approve', 'Approve CashFlow reversals and adjustments');

insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.key in ('owner', 'admin') and r.shop_id is null and p.key in ('cashflow.read', 'cashflow.write', 'cashflow.approve');

-- A shop with no subscription row is not limited (as everywhere else today).
create function private.shop_has_product(p_shop uuid, p_product text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select p_product = any (p.products) from public.subscriptions s join public.plans p on p.code = s.plan_code where s.shop_id = p_shop), true)
$$;
revoke all on function private.shop_has_product(uuid, text) from public;
grant execute on function private.shop_has_product(uuid, text) to app_api, app_worker;

drop policy cf_journals_api_read on public.cf_journals;
drop policy cf_entries_api_read on public.cf_entries;
create policy cf_journals_api_read on public.cf_journals for select to app_api
  using (shop_id = private.current_shop_id() and private.shop_has_product(shop_id, 'cashflow')
    and 'cashflow.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
create policy cf_entries_api_read on public.cf_entries for select to app_api
  using (shop_id = private.current_shop_id() and private.shop_has_product(shop_id, 'cashflow')
    and 'cashflow.read' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));
