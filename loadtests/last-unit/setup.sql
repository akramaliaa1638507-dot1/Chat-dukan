-- Phase 151: puts ONE unit on the shelf of the test variant. Run by run.sh:  psql "$DATABASE_URL" -v shop=<shop id> -v variant=<variant id> -f setup.sql
-- Written without a database: NOT run yet. Staging only. Use a variant with NO open orders: the stock numbers are overwritten.
\set ON_ERROR_STOP on
select (count(*) > 0) as has_active from public.stock_reservations where shop_id = :'shop' and variant_id = :'variant' and status = 'active' \gset
\if :has_active
  \echo 'Refusing: this variant has active reservations. Use a variant with no open orders.'
  select 1 / 0;
\endif
update public.inventory_levels set reserved = 0, on_hand = 1 where shop_id = :'shop' and variant_id = :'variant';
select count(*) as level_rows from public.inventory_levels where shop_id = :'shop' and variant_id = :'variant' and on_hand = 1 and reserved = 0 \gset
\if :level_rows
\else
  \echo 'No stock row for this shop and variant. Check SHOP_ID and VARIANT_ID.'
  select 1 / 0;
\endif
