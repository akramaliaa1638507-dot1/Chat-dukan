-- Phase 18: checks for the outbox and the queue helpers (migration 16). Run by hand against a LOCAL Supabase database after the sixteen migrations:
-- psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/job_queue.sql
-- One transaction, rolled back. Written without a database: NOT run (owner testing policy: tests run at the final stage).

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

insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a18@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b18@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test18', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test18', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- ---------------------------------------------------------------- 1. enqueue: only for the shop of the transaction, idempotent, shaped
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
declare a record; b record;
begin
  select * into a from private.enqueue_outbox_event(current_setting('test.shop_a')::uuid, 'order.accepted', 'k1');
  if not a.inserted then raise exception 'first enqueue must insert'; end if;
  select * into b from private.enqueue_outbox_event(current_setting('test.shop_a')::uuid, 'order.accepted', 'k1');
  if b.inserted or b.event_id <> a.event_id then raise exception 'a repeated key must return the first row'; end if;
end $$;
select pg_temp.expect_error($q$select * from private.enqueue_outbox_event(current_setting('test.shop_b')::uuid, 'order.accepted', 'evil')$q$, '42501');
select pg_temp.expect_error($q$select * from private.enqueue_outbox_event(null, 'order.accepted', 'nul')$q$, '42501');
select pg_temp.expect_error($q$select * from private.enqueue_outbox_event(current_setting('test.shop_a')::uuid, 'Bad Type', 'k2')$q$, '23514');
select pg_temp.expect_error($q$select * from private.enqueue_outbox_event(current_setting('test.shop_a')::uuid, 'a.b', 'k3', null, null, null, '[1]'::jsonb)$q$, '23514');
select pg_temp.expect_error($q$select * from private.enqueue_outbox_event(current_setting('test.shop_a')::uuid, 'a.b', 'k4', null, null, null, jsonb_build_object('t', repeat('x', 5000)))$q$, '23514');
-- no direct write by any backend role
select pg_temp.expect_error($q$insert into private.outbox_events (shop_id, idempotency_key, event_type) values (current_setting('test.shop_a')::uuid, 'direct', 'a.b')$q$, '42501');
select pg_temp.expect_error($q$update private.outbox_events set status = 'processed'$q$, '42501');
select pg_temp.expect_error($q$delete from private.outbox_events$q$, '42501');
-- the API role cannot claim, finish, list, replay or look at statistics
select pg_temp.expect_error($q$select * from private.claim_outbox_events()$q$, '42501');
select pg_temp.expect_error($q$select private.complete_outbox_event(gen_random_uuid())$q$, '42501');
select pg_temp.expect_error($q$select * from private.list_dead_letters()$q$, '42501');
select pg_temp.expect_error($q$select private.replay_dead_letter('outbox', gen_random_uuid())$q$, '42501');
select pg_temp.expect_error($q$select * from private.queue_stats()$q$, '42501');
reset role;

-- shop B writes its own row with the same key (a different shop: allowed) and a row of a thread
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select private.enqueue_outbox_event(current_setting('test.shop_b')::uuid, 'order.accepted', 'k1');
reset role;

-- ---------------------------------------------------------------- 2. row level security: each shop reads only its own rows
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
begin
  if (select count(*) from private.outbox_events) <> 1 then raise exception 'shop A must see exactly its own row'; end if;
  if exists (select 1 from private.outbox_events where shop_id <> current_setting('test.shop_a')::uuid) then raise exception 'shop A sees a row of shop B'; end if;
end $$;
select set_config('app.shop_id', '', true);
do $$ begin if (select count(*) from private.outbox_events) <> 0 then raise exception 'no shop in the transaction must see nothing'; end if; end $$;
reset role;

-- ---------------------------------------------------------------- 3. claim: cap per shop, one run per thread, excluded types, round robin
-- test data written by the table owner (this session), so the shop check of enqueue does not get in the way
insert into private.outbox_events (shop_id, idempotency_key, event_type, thread_key)
select current_setting('test.shop_a')::uuid, 'n' || g, 'a.b', null from generate_series(1, 6) g;
insert into private.outbox_events (shop_id, idempotency_key, event_type, thread_key) values
  (current_setting('test.shop_a')::uuid, 't1', 'agent.run', 'agent:conv1'),
  (current_setting('test.shop_a')::uuid, 't2', 'agent.run', 'agent:conv1');

set local role app_worker;
do $$
declare n_a integer; n_b integer; n_ai integer;
begin
  -- AI switch: agent.run rows are left alone
  select count(*) into n_ai from private.claim_outbox_events(50, 3, 60, 8, array['agent.run']) c where c.event_type = 'agent.run';
  if n_ai <> 0 then raise exception 'an excluded type was claimed'; end if;
end $$;
reset role;
do $$
declare n_a integer; n_b integer;
begin
  -- the first call above already leased up to 3 rows of shop A and the single row of shop B. A second call must add nothing for A (cap 3).
  select count(*) filter (where shop_id = current_setting('test.shop_a')::uuid), count(*) filter (where shop_id = current_setting('test.shop_b')::uuid)
    into n_a, n_b from private.outbox_events where status = 'processing';
  if n_a <> 3 then raise exception 'shop A must have exactly 3 rows running, has %', n_a; end if;
  if n_b <> 1 then raise exception 'shop B must have its row running (round robin), has %', n_b; end if;
end $$;

set local role app_worker;
do $$
declare n integer;
begin
  select count(*) into n from private.claim_outbox_events(50, 3, 60, 8, '{}');
  if n <> 0 then raise exception 'a shop at its cap must get nothing more, got %', n; end if;
end $$;
reset role;

-- finishing frees a slot; the thread rule lets only one of t1 and t2 run at once
update private.outbox_events set status = 'processed', processed_at = now(), locked_until = null
where shop_id = current_setting('test.shop_a')::uuid and status = 'processing';
set local role app_worker;
do $$
declare n_threads integer;
begin
  perform * from private.claim_outbox_events(50, 5, 60, 8, '{}');
  select count(*) into n_threads from private.outbox_events where idempotency_key in ('t1', 't2') and status = 'processing';
  if n_threads > 1 then raise exception 'two rows of one thread run at once'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 4. complete and fail only inside the row's own shop
do $$
declare v_id uuid;
begin
  select id into v_id from private.outbox_events where shop_id = current_setting('test.shop_b')::uuid and status = 'processing';
  perform set_config('test.row_b', v_id::text, true);
end $$;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
begin
  if private.complete_outbox_event(current_setting('test.row_b')::uuid) then raise exception 'shop A finished a row of shop B'; end if;
  if private.fail_outbox_event(current_setting('test.row_b')::uuid, 'x', 1) <> 'ignored' then raise exception 'shop A failed a row of shop B'; end if;
end $$;
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
begin
  if private.fail_outbox_event(current_setting('test.row_b')::uuid, 'boom', 30, false, 8) <> 'failed' then raise exception 'a transient failure must be failed'; end if;
  if private.complete_outbox_event(current_setting('test.row_b')::uuid) then raise exception 'a failed row is no longer leased: completing must do nothing'; end if;
end $$;
reset role;
do $$
begin
  if (select available_at from private.outbox_events where id = current_setting('test.row_b')::uuid) < now() + interval '25 seconds' then raise exception 'backoff not applied'; end if;
end $$;
set local role app_worker;
select pg_temp.expect_error($q$select private.fail_outbox_event(gen_random_uuid(), 'x', 100000)$q$, '22023');
reset role;

-- permanent failure and the attempt maximum both lead to dead
update private.outbox_events set status = 'pending', available_at = now(), attempts = 7 where id = current_setting('test.row_b')::uuid;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
declare v text;
begin
  perform * from private.claim_outbox_events(10, 3, 60, 8, '{}');
  select private.fail_outbox_event(current_setting('test.row_b')::uuid, 'last', 5, false, 8) into v;
  if v <> 'dead' then raise exception 'the eighth attempt must be dead, got %', v; end if;
end $$;
reset role;

-- a lease that ran out too often is dead
insert into private.outbox_events (shop_id, idempotency_key, event_type, status, attempts, locked_until)
values (current_setting('test.shop_b')::uuid, 'lapsed', 'a.b', 'processing', 8, now() - interval '1 minute');
set local role app_worker;
do $$ begin perform * from private.claim_outbox_events(10, 3, 60, 8, '{}'); end $$;
reset role;
do $$ begin if (select status from private.outbox_events where idempotency_key = 'lapsed') <> 'dead' then raise exception 'a lapsed lease at the maximum must be dead'; end if; end $$;

-- ---------------------------------------------------------------- 5. dead letters, replay, statistics
set local role app_worker;
do $$
declare n_outbox integer; r boolean; s record;
begin
  select count(*) into n_outbox from private.list_dead_letters(50) where source = 'outbox';
  if n_outbox < 2 then raise exception 'the two dead rows must be listed, got %', n_outbox; end if;
  if exists (select 1 from private.list_dead_letters(50) d where d.last_error is not null and char_length(d.last_error) > 500) then raise exception 'error text too long'; end if;
  r := private.replay_dead_letter('outbox', (select id from private.outbox_events where idempotency_key = 'lapsed'));
  if not r then raise exception 'replay of a dead row must succeed'; end if;
  if private.replay_dead_letter('outbox', (select id from private.outbox_events where idempotency_key = 'lapsed')) then raise exception 'a row that is not dead must not be replayed'; end if;
  if not exists (select 1 from private.queue_stats() where source = 'outbox' and status = 'dead' and n >= 1) then raise exception 'statistics must show the dead row'; end if;
end $$;
select pg_temp.expect_error($q$select private.replay_dead_letter('nonsense', gen_random_uuid())$q$, '22023');
reset role;
do $$
begin
  if (select status || attempts::text from private.outbox_events where idempotency_key = 'lapsed') <> 'pending0' then raise exception 'a replayed row must start again with zero attempts'; end if;
end $$;

-- ---------------------------------------------------------------- 6. purge
update private.outbox_events set status = 'processed', processed_at = now() - interval '40 days', locked_until = null where idempotency_key = 'n1';
set local role app_worker;
do $$
declare n integer;
begin
  select private.purge_outbox_events(30) into n;
  if n < 1 then raise exception 'a row processed 40 days ago must be deleted'; end if;
end $$;
select pg_temp.expect_error($q$select private.purge_outbox_events(3)$q$, '22023');
reset role;
do $$ begin if exists (select 1 from private.outbox_events where idempotency_key = 'n1') then raise exception 'purged row is still there'; end if; end $$;

-- ---------------------------------------------------------------- 7. helpers for the scheduled jobs
insert into private.request_keys (user_id, key, shop_id, created_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), current_setting('test.shop_a')::uuid, now() - interval '10 days'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), current_setting('test.shop_a')::uuid, now());
set local role app_worker;
do $$
declare n integer;
begin
  select private.purge_request_keys(7) into n;
  if n <> 1 then raise exception 'exactly the 10 day old key must be deleted, got %', n; end if;
  perform * from private.shops_with_due_reservations(10); -- runs; no reservation exists in this test
end $$;
select pg_temp.expect_error($q$select private.purge_request_keys(0)$q$, '22023');
select pg_temp.expect_error($q$select * from private.claim_outbox_events(0)$q$, '22023');
reset role;
-- the API role may not use the helpers
set local role app_api;
select pg_temp.expect_error($q$select private.purge_request_keys(7)$q$, '42501');
select pg_temp.expect_error($q$select * from private.shops_with_due_reservations(10)$q$, '42501');
reset role;

-- ---------------------------------------------------------------- 8. schema pgboss: only the worker role has any right on it
do $$
begin
  if has_schema_privilege('anon', 'pgboss', 'USAGE') or has_schema_privilege('authenticated', 'pgboss', 'USAGE') or has_schema_privilege('app_api', 'pgboss', 'USAGE') then
    raise exception 'a role other than app_worker has a right on schema pgboss';
  end if;
  if not (has_schema_privilege('app_worker', 'pgboss', 'USAGE') and has_schema_privilege('app_worker', 'pgboss', 'CREATE')) then
    raise exception 'app_worker must be able to use and create in schema pgboss';
  end if;
end $$;

do $$ begin raise notice 'ALL JOB QUEUE CHECKS PASSED'; end $$;
rollback;
