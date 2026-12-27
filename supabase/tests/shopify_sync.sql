-- Phase 186: checks for migration 72 (the worker writes only the products of a connected store). Rolled back. NOT run yet.
begin;
create function pg_temp.expect_error(p_sql text, p_state text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected SQLSTATE % but the statement succeeded: %', p_state, p_sql;
exception when others then
  if sqlstate <> p_state then raise exception 'expected SQLSTATE % but got % (%) for: %', p_state, sqlstate, sqlerrm, p_sql; end if;
end $$;

set local session_replication_role = replica;
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('72000000-0000-4000-8000-000000000001', 'S one', 'ss-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.products (id, shop_id, name) values ('72000000-0000-4000-8000-0000000000a1', '72000000-0000-4000-8000-000000000001', 'Hand made');
set local session_replication_role = origin;
insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id) values
  ('72000000-0000-4000-8000-0000000000c1', '72000000-0000-4000-8000-000000000001', 'commerce', 'shopify', 'connected', 'sync.myshopify.com');

set local role app_worker;
select set_config('app.shop_id', '72000000-0000-4000-8000-000000000001', true), set_config('app.actor_type', 'system', true);
-- without a named account nothing is written
select pg_temp.expect_error($q$insert into public.products (shop_id, name) values ('72000000-0000-4000-8000-000000000001', 'x')$q$, 'CD020');
select set_config('app.sync_account', '72000000-0000-4000-8000-0000000000c1', true);
insert into public.products (id, shop_id, name) values ('72000000-0000-4000-8000-0000000000a2', '72000000-0000-4000-8000-000000000001', 'From store');
-- a product that is not linked to the store stays untouched
select pg_temp.expect_error($q$update public.products set name = 'x' where id = '72000000-0000-4000-8000-0000000000a1'$q$, 'CD020');
insert into public.external_refs (shop_id, integration_account_id, product_id, external_id, external_updated_at) values ('72000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-0000000000c1', '72000000-0000-4000-8000-0000000000a2', '1', now());
insert into public.product_variants (shop_id, product_id, name, price_minor) values ('72000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-0000000000a2', 'V', 100);
update public.products set name = 'From store 2' where id = '72000000-0000-4000-8000-0000000000a2';
rollback;

-- Migration 73: only the job role runs the nightly function, and it removes old links only.
begin;
set local session_replication_role = replica;
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('73000000-0000-4000-8000-000000000001', 'R one', 'rr-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.products (id, shop_id, name) values ('73000000-0000-4000-8000-0000000000a1', '73000000-0000-4000-8000-000000000001', 'P');
insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id, updated_at) values
  ('73000000-0000-4000-8000-0000000000c1', '73000000-0000-4000-8000-000000000001', 'commerce', 'shopify', 'revoked', 'old.myshopify.com', now() - interval '21 days');
insert into public.external_refs (shop_id, integration_account_id, product_id, external_id, external_updated_at) values
  ('73000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-0000000000c1', '73000000-0000-4000-8000-0000000000a1', '1', now());
set local session_replication_role = origin;
set local role app_api;
do $$ begin
  perform * from private.shopify_reconcile_page(null, 10);
  raise exception 'app_api must not run this';
exception when insufficient_privilege then null;
end $$;
set local role app_worker;
select * from private.shopify_reconcile_page(null, 10);
reset role;
do $$ begin
  if exists (select 1 from public.external_refs where integration_account_id = '73000000-0000-4000-8000-0000000000c1') then raise exception 'old link was not removed'; end if;
  if not exists (select 1 from public.products where id = '73000000-0000-4000-8000-0000000000a1') then raise exception 'the product must stay'; end if;
end $$;
rollback;
