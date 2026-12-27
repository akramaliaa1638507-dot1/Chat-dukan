-- Phase 184: checks for migration 71 (external references, one Shopify store per shop). One transaction, rolled back. NOT run yet.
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
  ('71000000-0000-4000-8000-000000000001', 'X one', 'xr-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('71000000-0000-4000-8000-000000000002', 'X two', 'xr-two', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.products (id, shop_id, name) values
  ('71000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-000000000001', 'P one'), ('71000000-0000-4000-8000-0000000000a2', '71000000-0000-4000-8000-000000000001', 'P two');
insert into public.product_variants (id, shop_id, product_id, name, price_minor) values
  ('71000000-0000-4000-8000-0000000000b1', '71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-0000000000a1', 'V one', 100);
set local session_replication_role = origin;

insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id) values
  ('71000000-0000-4000-8000-0000000000c1', '71000000-0000-4000-8000-000000000001', 'commerce', 'shopify', 'connected', 'one.myshopify.com'),
  ('71000000-0000-4000-8000-0000000000c2', '71000000-0000-4000-8000-000000000002', 'commerce', 'shopify', 'pending', 'one.myshopify.com');
-- the store is taken, and a shop has one live store
select pg_temp.expect_error($q$update public.integration_accounts set status = 'connected' where id = '71000000-0000-4000-8000-0000000000c2'$q$, '23505');
select pg_temp.expect_error($q$insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id) values ('71000000-0000-4000-8000-000000000001', 'commerce', 'shopify', 'error', 'other.myshopify.com')$q$, '23505');

set local role app_worker;
select set_config('app.shop_id', '71000000-0000-4000-8000-000000000001', true);
-- a variant under the wrong product (before any reference exists, so the foreign key is what refuses it)
select pg_temp.expect_error($q$insert into public.external_refs (shop_id, integration_account_id, product_id, variant_id, external_id, external_updated_at) values ('71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-0000000000c1', '71000000-0000-4000-8000-0000000000a2', '71000000-0000-4000-8000-0000000000b1', '8', now())$q$, '23503');
insert into public.external_refs (shop_id, integration_account_id, product_id, external_id, external_updated_at) values ('71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-0000000000c1', '71000000-0000-4000-8000-0000000000a1', '7', now());
-- the same number as a variant id is allowed
insert into public.external_refs (shop_id, integration_account_id, product_id, variant_id, external_id, external_updated_at) values ('71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-0000000000c1', '71000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000b1', '7', now());
update public.external_refs set external_updated_at = now() where external_id = '7';
select pg_temp.expect_error($q$insert into public.external_refs (shop_id, integration_account_id, product_id, external_id, external_updated_at) values ('71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-0000000000c1', '71000000-0000-4000-8000-0000000000a2', '7', now())$q$, '23505');
-- the account of another shop
select pg_temp.expect_error($q$insert into public.external_refs (shop_id, integration_account_id, product_id, external_id, external_updated_at) values ('71000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-0000000000c2', '71000000-0000-4000-8000-0000000000a2', '9', now())$q$, '23503');
select pg_temp.expect_error($q$update public.external_refs set external_id = '10'$q$, '42501');
select pg_temp.expect_error($q$delete from public.external_refs$q$, '42501');

select set_config('app.shop_id', '71000000-0000-4000-8000-000000000002', true);
do $$ begin
  if exists (select 1 from public.external_refs) then raise exception 'another shop sees the references'; end if;
end $$;
rollback;
