-- Phase 180d: checks for migrations 69 and 70 (logistics advice). One transaction, rolled back. NOT run yet.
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
  ('69000000-0000-4000-8000-000000000001', 'L one', 'lg-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('69000000-0000-4000-8000-000000000002', 'L two', 'lg-two', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.deliveries (id, shop_id, order_id, method, courier_key, requested_by_type, currency, idempotency_key) values
  ('69000000-0000-4000-8000-0000000000d1', '69000000-0000-4000-8000-000000000001', '69000000-0000-4000-8000-0000000000a1', 'courier', 'manual_courier', 'system', 'PKR', 'lg-idem-1');
insert into public.delivery_exceptions (id, shop_id, delivery_id, kind) values
  ('69000000-0000-4000-8000-0000000000e1', '69000000-0000-4000-8000-000000000001', '69000000-0000-4000-8000-0000000000d1', 'unusual_delay');
insert into public.ai_agents (id, scope_type, shop_id, kind, status, autonomy_level) values
  ('69000000-0000-4000-8000-0000000000f1', 'shop', '69000000-0000-4000-8000-000000000001', 'logistics_exception', 'active', 1);
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type) values
  ('69000000-0000-4000-8000-0000000000b1', '69000000-0000-4000-8000-0000000000f1', 'shop', '69000000-0000-4000-8000-000000000001', 'logistics_exception', 'manual');
set local session_replication_role = origin;

set local role app_worker;
select set_config('app.shop_id', '69000000-0000-4000-8000-000000000001', true);
select set_config('app.actor_type', 'ai', true);
do $$ begin
  if (select c.kind from private.ai_exception_context('69000000-0000-4000-8000-0000000000e1') c) <> 'unusual_delay' then raise exception 'wrong context'; end if;
  if not (select a.created from private.ai_advise_exception('69000000-0000-4000-8000-0000000000e1', 'wait', '{}', '69000000-0000-4000-8000-0000000000f1', '69000000-0000-4000-8000-0000000000b1') a) then raise exception 'first advice not stored'; end if;
  if (select a.created from private.ai_advise_exception('69000000-0000-4000-8000-0000000000e1', 'contact_courier', '{}', '69000000-0000-4000-8000-0000000000f1', '69000000-0000-4000-8000-0000000000b1') a) then raise exception 'fresh advice replaced'; end if;
end $$;
select pg_temp.expect_error($q$select * from private.ai_advise_exception('69000000-0000-4000-8000-0000000000e1', 'ask_customer_address', '{city}', '69000000-0000-4000-8000-0000000000f1', '69000000-0000-4000-8000-0000000000b1')$q$, 'CD171');
select pg_temp.expect_error($q$select * from public.delivery_exception_advice$q$, '42501');

reset role;
update public.delivery_exception_advice set created_at = now() - interval '25 hours' where exception_id = '69000000-0000-4000-8000-0000000000e1';
set local role app_worker;
do $$ begin
  if not (select a.created from private.ai_advise_exception('69000000-0000-4000-8000-0000000000e1', 'contact_courier', '{}', '69000000-0000-4000-8000-0000000000f1', '69000000-0000-4000-8000-0000000000b1') a) then raise exception 'old advice not replaced'; end if;
end $$;

select set_config('app.shop_id', '69000000-0000-4000-8000-000000000002', true);
select pg_temp.expect_error($q$select * from private.ai_exception_context('69000000-0000-4000-8000-0000000000e1')$q$, 'CD170');
rollback;
