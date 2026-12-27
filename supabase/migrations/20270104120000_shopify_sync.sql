-- Phase 186 part 1, migration 72: the worker may write the products of a connected Shopify store. Forward-only. NOT run yet.
-- The catalog stays person-only. One narrow case is added: the job role, in a transaction that names a CONNECTED Shopify
-- account of its own shop (app.sync_account), may insert products and variants and change the ones linked to that account.

create function private.sync_account_id() returns uuid
language sql stable
set search_path = ''
as $$
  select a.id from public.integration_accounts a
  where private.current_actor_type() = 'system'
    and a.id::text = current_setting('app.sync_account', true)
    and a.shop_id = private.current_shop_id()
    and a.provider_key = 'shopify' and a.status = 'connected'
$$;
revoke all on function private.sync_account_id() from public;
grant execute on function private.sync_account_id() to app_api, app_worker;

create function private.products_actor_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() = 'user' then
    return new;
  end if;
  if current_user = 'app_worker' and private.sync_account_id() is not null then
    if tg_op = 'INSERT' or exists (select 1 from public.external_refs r where r.integration_account_id = private.sync_account_id() and r.product_id = new.id and r.variant_id is null) then
      return new;
    end if;
  end if;
  raise exception 'only a human-authenticated request may change %', tg_table_name using errcode = 'CD020';
end
$$;
revoke all on function private.products_actor_guard() from public;
drop trigger products_human_only on public.products;
create trigger products_human_only before insert or update on public.products
  for each row execute function private.products_actor_guard();

-- Migration 66's rules, unchanged, plus the sync case: a variant of a product linked to the named account.
create or replace function private.product_variants_actor_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() = 'user' then
    return new;
  end if;
  if tg_op = 'UPDATE' and private.current_actor_type() = 'ai' and current_user not in ('app_api', 'app_worker')
     and (to_jsonb(new) - 'price_minor' - 'updated_at') = (to_jsonb(old) - 'price_minor' - 'updated_at') then
    return new;
  end if;
  if current_user = 'app_worker' and private.current_actor_type() = 'system'
     and exists (select 1 from public.external_refs r where r.integration_account_id = private.sync_account_id() and r.product_id = new.product_id and r.variant_id is null) then
    return new;
  end if;
  raise exception 'only a human-authenticated request may change %', tg_table_name using errcode = 'CD020';
end
$$;

grant insert on public.products, public.product_variants to app_worker;
grant update (name, status) on public.products to app_worker;
grant update (name, sku, price_minor, status, position) on public.product_variants to app_worker;

-- The job role had no access to shops at all; it needs the currency of its own shop.
grant select (id, default_currency) on public.shops to app_worker;
create policy shops_worker_select on public.shops for select to app_worker using (id = private.current_shop_id());
