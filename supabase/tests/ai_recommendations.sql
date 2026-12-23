-- Phase 123 (old name 39A part 3): checks for migration 20261214120000_ai_recommendations.sql (refund recommendations of the merchant AI).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_recommendations.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 42501 no right or not an AI run, CD135 not confirmed, CD136 nothing to refund, CD137 agent or run of another shop, P0002 no such payment, 23514 check.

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

insert into auth.users (id, aud, role, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', 'authenticated', 'authenticated', 'a123@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123', 'authenticated', 'authenticated', 'b123@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', 'Shop A', 'shop-a-test123', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123', 'Shop B', 'shop-b-test123', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- Seed (superuser, triggers off). Shop A: three orders with a confirmed payment of 5000 each:
--   o1 cancelled (a candidate), o2 completed with a returned delivery and 1000 already refunded (a candidate, 4000 left), o3 completed and fine (NOT a candidate).
--   o4 cancelled with a PENDING payment (not confirmed). o5 cancelled, payment confirmed and fully refunded (nothing left).
-- Shop B: o6 cancelled with a confirmed payment of 7000 (must stay invisible to shop A).
set local session_replication_role = replica;
insert into public.ai_agents (id, scope_type, shop_id, kind, status, autonomy_level) values
  ('a0000000-0000-4000-8000-000000123a01', 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 1),
  ('b0000000-0000-4000-8000-000000123a01', 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active', 1)
on conflict (shop_id, kind) do update set status = 'active';
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type, status, end_reason, ended_at) values
  ('a0000000-0000-4000-8000-000000123b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('b0000000-0000-4000-8000-000000123b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now());
insert into public.orders (id, shop_id, order_number, customer_id, status, cancel_reason, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values
  ('a0000000-0000-4000-8000-000000123a01', current_setting('test.shop_a')::uuid, 1, 'a0000000-0000-4000-8000-000000123c01', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-123-01'),
  ('a0000000-0000-4000-8000-000000123a02', current_setting('test.shop_a')::uuid, 2, 'a0000000-0000-4000-8000-000000123c01', 'completed', null, 'PKR', 5000, 5000, 'merchant', 'idem-a-123-02'),
  ('a0000000-0000-4000-8000-000000123a03', current_setting('test.shop_a')::uuid, 3, 'a0000000-0000-4000-8000-000000123c02', 'completed', null, 'PKR', 5000, 5000, 'merchant', 'idem-a-123-03'),
  ('a0000000-0000-4000-8000-000000123a04', current_setting('test.shop_a')::uuid, 4, 'a0000000-0000-4000-8000-000000123c02', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-123-04'),
  ('a0000000-0000-4000-8000-000000123a05', current_setting('test.shop_a')::uuid, 5, 'a0000000-0000-4000-8000-000000123c02', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-123-05'),
  ('b0000000-0000-4000-8000-000000123a01', current_setting('test.shop_b')::uuid, 1, 'b0000000-0000-4000-8000-000000123c01', 'cancelled', 'fixture cancellation', 'PKR', 7000, 7000, 'merchant', 'idem-b-123-01');
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, status, verification_level, refunded_minor, confirmed_at, idempotency_key) values
  ('a0000000-0000-4000-8000-000000123f01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a01', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-12301'),
  ('a0000000-0000-4000-8000-000000123f02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a02', 'cod', 5000, 'PKR', 'partially_refunded', 'merchant_confirmed', 1000, now(), 'pay-idem-12302'),
  ('a0000000-0000-4000-8000-000000123f03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a03', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-12303'),
  ('a0000000-0000-4000-8000-000000123f04', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a04', 'cod', 5000, 'PKR', 'pending', 'none', 0, null, 'pay-idem-12304'),
  ('a0000000-0000-4000-8000-000000123f05', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a05', 'cod', 5000, 'PKR', 'refunded', 'merchant_confirmed', 5000, now(), 'pay-idem-12305'),
  ('b0000000-0000-4000-8000-000000123f01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000123a01', 'cod', 7000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-12306');
insert into public.deliveries (id, shop_id, order_id, method, courier_key, status, requested_by_type, currency, cod_amount_minor, attempts, idempotency_key) values
  ('a0000000-0000-4000-8000-000000123d01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a02', 'courier', 'tcs', 'returned', 'system', 'PKR', 5000, 1, 'del-idem-12301');
set local session_replication_role = origin;

-- 1. Candidates: o1 (cancelled) and o2 (returned delivery, 4000 left); not o3 (fine), o4 (not confirmed), o5 (nothing left); nothing of shop B ---------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare
  r record;
begin
  if (select array_agg(c.order_number order by c.order_number) from private.ai_refund_candidates(30) c) is distinct from array[1::bigint, 2::bigint] then
    raise exception 'candidates are wrong: %', (select array_agg(c::text) from private.ai_refund_candidates(30) c);
  end if;
  select * into r from private.ai_refund_candidates(30) c where c.order_number = 2;
  if r.refundable_minor <> 4000 or r.delivery_status <> 'returned' or r.has_open_refund or r.has_open_recommendation then raise exception 'candidate 2 is wrong: %', r; end if;
  select * into r from private.ai_refund_candidates(30) c where c.order_number = 1;
  if r.refundable_minor <> 5000 or r.order_status <> 'cancelled' or r.delivery_status is not null then raise exception 'candidate 1 is wrong: %', r; end if;
end $$;

-- 2. Recommend: the database computes the amounts; a repeat returns the open one; the model cannot choose an amount ------------------------------------------
do $$
declare
  r record;
  r2 record;
begin
  select * into r from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f02', 'item_not_delivered', 'high', 'Delivery came back to the shop.', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01');
  if not r.created or r.max_refundable_minor <> 4000 or r.suggested_amount_minor <> 4000 or r.currency <> 'PKR' then raise exception 'first recommendation is wrong: %', r; end if;
  select * into r2 from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f02', 'goodwill', 'low', 'Another run, another reason.', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01');
  if r2.created or r2.recommendation_id <> r.recommendation_id then raise exception 'a repeat must return the open recommendation: %', r2; end if;
  if (select count(*) from private.ai_refund_candidates(30) c where c.has_open_recommendation) <> 1 then raise exception 'the candidate must show its open recommendation'; end if;
end $$;
reset role;
-- what was stored (superuser): ids and amounts of the database, the model's words only in rationale
do $$
begin
  if (select count(*) from public.ai_recommendations) <> 1 then raise exception 'exactly one recommendation must exist'; end if;
  if not exists (select 1 from public.ai_recommendations a where a.payment_id = 'a0000000-0000-4000-8000-000000123f02' and a.kind = 'refund' and a.status = 'open' and a.reason_code = 'item_not_delivered' and a.confidence = 'high'
                 and a.evidence ->> 'delivery_id' = 'a0000000-0000-4000-8000-000000123d01' and a.evidence ->> 'order_id' = 'a0000000-0000-4000-8000-000000123a02') then
    raise exception 'the stored recommendation or its evidence is wrong';
  end if;
end $$;

-- 3. Refusals ---------------------------------------------------------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f04', 'other', 'low', 'x', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, 'CD135');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f05', 'other', 'low', 'x', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, 'CD135');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('b0000000-0000-4000-8000-000000123f01', 'other', 'low', 'x', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, 'P0002');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f01', 'other', 'low', 'x', 'b0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f01', 'other', 'low', 'x', 'a0000000-0000-4000-8000-000000123a01', 'b0000000-0000-4000-8000-000000123b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f01', 'because', 'low', 'x', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, '23514');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f01', 'other', 'certain', 'x', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, '23514');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f01', 'other', 'low', '', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, '23514');
-- nothing is left to refund once a refund request holds the rest (o2: 4000 left, a request of 4000 is waiting)
reset role;
set local session_replication_role = replica;
update public.ai_recommendations set status = 'dismissed';
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000123e01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123f02', 'a0000000-0000-4000-8000-000000123a02', 4000, 'PKR', 'requested', 'manual', 'item_damaged', 'merchant', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', 'ref-idem-12301');
set local session_replication_role = origin;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f02', 'other', 'low', 'x', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, 'CD136');
-- not an AI run, no shop, bad period
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$select * from private.ai_refund_candidates(30)$q$, '42501');
select pg_temp.expect_error($q$select * from private.ai_recommend_refund('a0000000-0000-4000-8000-000000123f01', 'other', 'low', 'x', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01')$q$, '42501');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error('select * from private.ai_refund_candidates(0)', '22023');
-- the worker cannot write the table by hand, and cannot read it outside a privacy request
select pg_temp.expect_error($q$insert into public.ai_recommendations (shop_id, agent_id, run_id, kind, order_id, payment_id, currency, max_refundable_minor, suggested_amount_minor, reason_code, confidence, rationale) values (current_setting('app.shop_id')::uuid, 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01', 'refund', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123f01', 'PKR', 1, 1, 'other', 'low', 'x')$q$, '42501');
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'open'$q$, '42501');
do $$
begin
  if (select count(*) from public.ai_recommendations) <> 0 then raise exception 'the worker must not read recommendations outside a privacy request'; end if;
end $$;
reset role;

-- 4. A person sees recommendations only with refunds.approve or payments.read, only of his shop; nobody writes by hand ----------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (select count(*) from public.ai_recommendations) <> 1 then raise exception 'the owner of shop A must see the one recommendation of shop A'; end if;
end $$;
select pg_temp.expect_error($q$insert into public.ai_recommendations (shop_id, agent_id, run_id, kind, currency, max_refundable_minor, suggested_amount_minor, reason_code, confidence, rationale) values (current_setting('app.shop_id')::uuid, 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01', 'other', 'PKR', 1, 1, 'other', 'low', 'x')$q$, '42501');
-- (phase 124: a person with refunds.approve may now change the decision columns, see ai_recommendation_decisions.sql; every other column stays closed)
select pg_temp.expect_error($q$update public.ai_recommendations set rationale = 'x'$q$, '42501');
select pg_temp.expect_error($q$delete from public.ai_recommendations$q$, '42501');
select pg_temp.expect_error('select * from private.ai_refund_candidates(30)', '42501');
reset role;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
begin
  if (select count(*) from public.ai_recommendations) <> 0 then raise exception 'shop B must not see shop A recommendations'; end if;
end $$;
reset role;

-- 5. Privacy: with the flag on the worker reads and deletes the rows of one customer's orders, nothing else -----------------------------------------------------
set local session_replication_role = replica;
insert into public.ai_recommendations (shop_id, agent_id, run_id, kind, order_id, payment_id, currency, max_refundable_minor, suggested_amount_minor, reason_code, confidence, rationale) values
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01', 'refund', 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123f01', 'PKR', 5000, 5000, 'other', 'low', 'of customer 1'),
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000123a01', 'a0000000-0000-4000-8000-000000123b01', 'refund', 'a0000000-0000-4000-8000-000000123a03', 'a0000000-0000-4000-8000-000000123f03', 'PKR', 5000, 5000, 'other', 'low', 'of customer 2');
set local session_replication_role = origin;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.privacy_request', 'on', true);
do $$
declare
  n integer;
begin
  if (select count(*) from public.ai_recommendations) <> 3 then raise exception 'a privacy request must see the shop''s rows (3 incl. the dismissed one)'; end if;
  delete from public.ai_recommendations a using public.orders o where a.shop_id = o.shop_id and o.id = a.order_id and o.customer_id = 'a0000000-0000-4000-8000-000000123c01';
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'erasing customer 1 must delete 2 rows, deleted %', n; end if;
  if (select count(*) from public.ai_recommendations) <> 1 then raise exception 'customer 2 must keep its row'; end if;
end $$;
reset role;

rollback;
