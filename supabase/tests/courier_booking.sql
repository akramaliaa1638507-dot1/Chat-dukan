-- Phase 170 (old name 40 part 1): checks for migration 20261228120000_courier_booking.sql (delivery_jobs, booking_attempts, tracking_events).
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/courier_booking.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- The fixtures (shop, order, deliveries) are inserted with triggers and foreign keys OFF (session_replication_role = replica) so this test does not repeat the
-- delivery and order rules (their own tests do). Everything after that runs with triggers ON, as the worker role.
-- SQLSTATE: CD160 events append only, CD161 not the system, CD162 identity or frozen, CD163 invalid move, CD164 job rules, CD165 attempt rules, 23505 unique, 42501 no right.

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
  ('65000000-0000-4000-8000-000000000001', 'C one', 'cb-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('65000000-0000-4000-8000-000000000002', 'C two', 'cb-two', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
-- Shop one: delivery d1 (courier), d2 (courier), d3 (own rider). Shop two: delivery d9 (courier).
insert into public.deliveries (id, shop_id, order_id, method, courier_key, requested_by_type, requested_by, currency, idempotency_key) values
  ('65000000-0000-4000-8000-0000000000d1', '65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000a1', 'courier', 'leopards', 'system', null, 'PKR', 'cb-idem-1'),
  ('65000000-0000-4000-8000-0000000000d2', '65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000a2', 'courier', 'leopards', 'system', null, 'PKR', 'cb-idem-2'),
  ('65000000-0000-4000-8000-0000000000d3', '65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000a3', 'own_rider', null, 'merchant', '65000000-0000-4000-8000-0000000000f3', 'PKR', 'cb-idem-3'),
  ('65000000-0000-4000-8000-0000000000d9', '65000000-0000-4000-8000-000000000002', '65000000-0000-4000-8000-0000000000a9', 'courier', 'leopards', 'system', null, 'PKR', 'cb-idem-9');
set local session_replication_role = origin;

-- 1. Only the system writes -------------------------------------------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', '65000000-0000-4000-8000-000000000001', true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d1', 'leopards')$q$, 'CD161');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d1', 'leopards')$q$, 'CD161');
select set_config('app.actor_type', 'system', true);

-- 2. Opening a job: courier deliveries only, queued and empty -----------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d3', 'leopards')$q$, 'CD164');
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key, status) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d1', 'leopards', 'booked')$q$, 'CD164');
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d1', 'Bad Key!')$q$, '23514');
-- a delivery of another shop cannot get a job in this shop (tenant foreign key)
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d9', 'leopards')$q$, '23503');
insert into public.delivery_jobs (id, shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-0000000000b1', '65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d1', 'leopards');
-- one live job per delivery
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d1', 'tcs')$q$, '23505');

-- 3. Job moves ----------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$update public.delivery_jobs set status = 'booked', booking_ref = 'X1' where id = '65000000-0000-4000-8000-0000000000b1'$q$, 'CD163');
select pg_temp.expect_error($q$update public.delivery_jobs set status = 'held' where id = '65000000-0000-4000-8000-0000000000b1'$q$, '23514');
select pg_temp.expect_error($q$update public.delivery_jobs set courier_key = 'tcs' where id = '65000000-0000-4000-8000-0000000000b1'$q$, '42501');
update public.delivery_jobs set status = 'booking' where id = '65000000-0000-4000-8000-0000000000b1';
do $$ begin
  if (select version from public.delivery_jobs where id = '65000000-0000-4000-8000-0000000000b1') <> 2 then raise exception 'version must grow with each update'; end if;
end $$;

-- 4. Attempts: only while booking; numbers follow; one open attempt; the move table; facts for each state ----------------------------------------------------
select pg_temp.expect_error($q$insert into public.booking_attempts (shop_id, job_id, attempt_no, courier_key, our_reference) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 2, 'leopards', 'ref-aaaaaaaa-0002')$q$, 'CD165');
select pg_temp.expect_error($q$insert into public.booking_attempts (shop_id, job_id, attempt_no, courier_key, our_reference) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 1, 'tcs', 'ref-aaaaaaaa-0001')$q$, 'CD165');
select pg_temp.expect_error($q$insert into public.booking_attempts (shop_id, job_id, attempt_no, courier_key, our_reference) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 1, 'leopards', 'short')$q$, '23514');
insert into public.booking_attempts (id, shop_id, job_id, attempt_no, courier_key, our_reference) values ('65000000-0000-4000-8000-0000000000c1', '65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 1, 'leopards', 'ref-aaaaaaaa-0001');
do $$ begin
  if (select attempts_made from public.delivery_jobs where id = '65000000-0000-4000-8000-0000000000b1') <> 1 then raise exception 'the job counts the attempt'; end if;
end $$;
-- a second attempt cannot open while the first is open
select pg_temp.expect_error($q$insert into public.booking_attempts (shop_id, job_id, attempt_no, courier_key, our_reference) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 2, 'leopards', 'ref-aaaaaaaa-0002')$q$, '23505');
-- the same reference twice for a courier is refused
select pg_temp.expect_error($q$insert into public.booking_attempts (shop_id, job_id, attempt_no, courier_key, our_reference) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 2, 'leopards', 'ref-aaaaaaaa-0001')$q$, '23505');
-- moves of recovery.ts: pending -> sent; not pending -> confirmed
select pg_temp.expect_error($q$update public.booking_attempts set status = 'confirmed', provider_booking_id = 'P1' where id = '65000000-0000-4000-8000-0000000000c1'$q$, 'CD163');
update public.booking_attempts set status = 'sent' where id = '65000000-0000-4000-8000-0000000000c1';
do $$ begin
  if (select sent_at from public.booking_attempts where id = '65000000-0000-4000-8000-0000000000c1') is null then raise exception 'sent_at is set by the trigger'; end if;
end $$;
-- a timeout is UNCERTAIN, never failed with a retry; facts are not written alone
select pg_temp.expect_error($q$update public.booking_attempts set provider_booking_id = 'P1' where id = '65000000-0000-4000-8000-0000000000c1'$q$, 'CD165');
update public.booking_attempts set status = 'uncertain', note = 'timeout' where id = '65000000-0000-4000-8000-0000000000c1';
-- an uncertain attempt still blocks a new one
select pg_temp.expect_error($q$insert into public.booking_attempts (shop_id, job_id, attempt_no, courier_key, our_reference) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 2, 'leopards', 'ref-aaaaaaaa-0002')$q$, '23505');
-- found at the courier needs the courier's id; not found needs nothing; neither goes back
select pg_temp.expect_error($q$update public.booking_attempts set status = 'reconciled_found' where id = '65000000-0000-4000-8000-0000000000c1'$q$, '23514');
select pg_temp.expect_error($q$update public.booking_attempts set status = 'failed', error_code = 'x' where id = '65000000-0000-4000-8000-0000000000c1'$q$, 'CD163');
update public.booking_attempts set status = 'reconciled_found', provider_booking_id = 'P-FOUND-1' where id = '65000000-0000-4000-8000-0000000000c1';
select pg_temp.expect_error($q$update public.booking_attempts set status = 'sent' where id = '65000000-0000-4000-8000-0000000000c1'$q$, 'CD163');
select pg_temp.expect_error($q$update public.booking_attempts set our_reference = 'ref-bbbbbbbb-0001' where id = '65000000-0000-4000-8000-0000000000c1'$q$, '42501');

-- 5. The job is booked with the courier's id, which belongs to one job -----------------------------------------------------------------------------------------
update public.delivery_jobs set status = 'booked', booking_ref = 'P-FOUND-1', tracking_number = 'TRK-1' where id = '65000000-0000-4000-8000-0000000000b1';
select pg_temp.expect_error($q$update public.delivery_jobs set booking_ref = 'OTHER' where id = '65000000-0000-4000-8000-0000000000b1'$q$, 'CD164');
select pg_temp.expect_error($q$update public.delivery_jobs set attempts_made = 0 where id = '65000000-0000-4000-8000-0000000000b1'$q$, 'CD164');
-- a second job (delivery d2) cannot take the same booking id of the same courier
insert into public.delivery_jobs (id, shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-0000000000b2', '65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d2', 'leopards');
update public.delivery_jobs set status = 'booking' where id = '65000000-0000-4000-8000-0000000000b2';
select pg_temp.expect_error($q$update public.delivery_jobs set status = 'booked', booking_ref = 'P-FOUND-1' where id = '65000000-0000-4000-8000-0000000000b2'$q$, '23505');
-- held needs a reason, and the reason is dropped when the job leaves held
update public.delivery_jobs set status = 'held', hold_reason = 'address unclear' where id = '65000000-0000-4000-8000-0000000000b2';
update public.delivery_jobs set status = 'queued' where id = '65000000-0000-4000-8000-0000000000b2';
do $$ begin
  if (select hold_reason from public.delivery_jobs where id = '65000000-0000-4000-8000-0000000000b2') is not null then raise exception 'hold_reason must clear'; end if;
end $$;
update public.delivery_jobs set status = 'cancelled' where id = '65000000-0000-4000-8000-0000000000b2';
select pg_temp.expect_error($q$update public.delivery_jobs set status = 'queued' where id = '65000000-0000-4000-8000-0000000000b2'$q$, 'CD163');

-- 6. Tracking events: append only, once per courier event id, for the courier of the job ------------------------------------------------------------------------
insert into public.tracking_events (shop_id, job_id, courier_key, provider_event_id, provider_status, mapped_status, occurred_at) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 'leopards', 'EV-1', 'Picked up', 'picked_up', now());
select pg_temp.expect_error($q$insert into public.tracking_events (shop_id, job_id, courier_key, provider_event_id, provider_status, occurred_at) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 'leopards', 'EV-1', 'Picked up', now())$q$, '23505');
select pg_temp.expect_error($q$insert into public.tracking_events (shop_id, job_id, courier_key, provider_event_id, provider_status, occurred_at) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 'tcs', 'EV-2', 'x', now())$q$, 'CD164');
select pg_temp.expect_error($q$insert into public.tracking_events (shop_id, job_id, courier_key, provider_event_id, provider_status, mapped_status, occurred_at) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000b1', 'leopards', 'EV-3', 'x', 'requested', now())$q$, '23514');
select pg_temp.expect_error($q$update public.tracking_events set provider_status = 'x'$q$, '42501');
select pg_temp.expect_error($q$delete from public.tracking_events$q$, '42501');

-- 7. Rights: the API role reads and never writes; another shop sees nothing -----------------------------------------------------------------------------------------
reset role;
set local role app_api;
select set_config('app.shop_id', '65000000-0000-4000-8000-000000000001', true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$insert into public.delivery_jobs (shop_id, delivery_id, courier_key) values ('65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-0000000000d1', 'leopards')$q$, '42501');
select pg_temp.expect_error($q$update public.delivery_jobs set status = 'cancelled'$q$, '42501');
select pg_temp.expect_error($q$update public.booking_attempts set status = 'failed'$q$, '42501');
select pg_temp.expect_error($q$delete from public.delivery_jobs$q$, '42501');
reset role;

set local role app_worker;
select set_config('app.shop_id', '65000000-0000-4000-8000-000000000002', true);
select set_config('app.actor_type', 'system', true);
do $$ begin
  if (select count(*) from public.delivery_jobs) <> 0 then raise exception 'shop two must not see shop one jobs'; end if;
  if (select count(*) from public.booking_attempts) <> 0 then raise exception 'shop two must not see shop one attempts'; end if;
  if (select count(*) from public.tracking_events) <> 0 then raise exception 'shop two must not see shop one events'; end if;
end $$;
reset role;

-- 8. A delivery that goes takes its jobs, attempts and events with it (shop erase) ---------------------------------------------------------------------------------
delete from public.deliveries where id = '65000000-0000-4000-8000-0000000000d1';
do $$ begin
  if exists (select 1 from public.delivery_jobs where id = '65000000-0000-4000-8000-0000000000b1') then raise exception 'the job goes with its delivery'; end if;
  if exists (select 1 from public.booking_attempts where job_id = '65000000-0000-4000-8000-0000000000b1') then raise exception 'attempts go with the job'; end if;
  if exists (select 1 from public.tracking_events where job_id = '65000000-0000-4000-8000-0000000000b1') then raise exception 'events go with the job'; end if;
end $$;

rollback;
