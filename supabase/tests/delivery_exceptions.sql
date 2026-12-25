-- Phase 177: checks for migration 20261230120000_delivery_exceptions.sql. One transaction, rolled back. NOT run yet.
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/delivery_exceptions.sql
begin;

create function pg_temp.expect_error(p_sql text, p_state text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected SQLSTATE % but the statement succeeded: %', p_state, p_sql;
exception when others then
  if sqlstate <> p_state then
    raise exception 'expected SQLSTATE % but got % (%) for: %', p_state, sqlstate, sqlerrm, p_sql;
  end if;
end $$;

set local session_replication_role = replica;
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('67000000-0000-4000-8000-000000000001', 'E one', 'ex-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('67000000-0000-4000-8000-000000000002', 'E two', 'ex-two', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.deliveries (id, shop_id, order_id, method, courier_key, requested_by_type, currency, idempotency_key) values
  ('67000000-0000-4000-8000-0000000000d1', '67000000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-0000000000a1', 'courier', 'manual_courier', 'system', 'PKR', 'ex-idem-1');
set local session_replication_role = origin;

set local role app_worker;
select set_config('app.shop_id', '67000000-0000-4000-8000-000000000001', true);
select set_config('app.actor_type', 'system', true);
insert into public.delivery_exceptions (shop_id, delivery_id, kind) values ('67000000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-0000000000d1', 'unusual_delay');
-- One open row per delivery and kind.
select pg_temp.expect_error($q$insert into public.delivery_exceptions (shop_id, delivery_id, kind) values ('67000000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-0000000000d1', 'unusual_delay')$q$, '23505');
-- "resolved" needs its time.
select pg_temp.expect_error($q$update public.delivery_exceptions set status = 'resolved'$q$, '23514');
update public.delivery_exceptions set status = 'resolved', resolved_at = now();
select pg_temp.expect_error($q$delete from public.delivery_exceptions$q$, '42501');

-- Another shop sees nothing.
select set_config('app.shop_id', '67000000-0000-4000-8000-000000000002', true);
do $$ begin
  if exists (select 1 from public.delivery_exceptions) then raise exception 'shop two can read shop one'; end if;
end $$;

rollback;
