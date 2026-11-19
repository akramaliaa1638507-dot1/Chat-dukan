-- Phase 17: checks for the webhook inbox (migration 15). Run by hand against a LOCAL Supabase database after the fifteen migrations:
-- psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/webhooks.sql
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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a17@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b17@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

-- two shops, each with a connected account; both shops also share one provider account id; one account is still pending
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test17', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test17', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);

select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id) values
  ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, 'channel', 'test_hook', 'connected', 'EXT-A'),
  ('a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2', current_setting('test.shop_a')::uuid, 'channel', 'test_hook', 'connected', 'EXT-SHARED'),
  ('a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3', current_setting('test.shop_a')::uuid, 'channel', 'test_hook', 'pending', 'EXT-PENDING');
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id) values
  ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, 'channel', 'test_hook', 'connected', 'EXT-B'),
  ('b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', current_setting('test.shop_b')::uuid, 'channel', 'test_hook', 'connected', 'EXT-SHARED');
reset role;

-- ---------------------------------------------------------------- 1. which shop does a provider account belong to
set local role app_api;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', '', true);
select set_config('app.actor_type', 'system', true);
do $$
declare r record;
begin
  select * into r from private.resolve_integration_account('test_hook', 'EXT-A');
  if r.shop_id is distinct from current_setting('test.shop_a')::uuid then raise exception 'EXT-A must resolve to shop A'; end if;
  if (select count(*) from private.resolve_integration_account('test_hook', 'EXT-B')) <> 1 then raise exception 'EXT-B must resolve to exactly one'; end if;
  if exists (select 1 from private.resolve_integration_account('test_hook', 'NOPE')) then raise exception 'an unknown account must not resolve'; end if;
  if exists (select 1 from private.resolve_integration_account('test_hook', 'EXT-PENDING')) then raise exception 'a pending account must not resolve'; end if;
  if exists (select 1 from private.resolve_integration_account('other_hook', 'EXT-A')) then raise exception 'another provider must not resolve'; end if;
  -- the same provider account id connected by two shops: BOTH rows come back, so the backend can refuse to guess
  if (select count(*) from private.resolve_integration_account('test_hook', 'EXT-SHARED')) <> 2 then raise exception 'a shared id must return two rows'; end if;
end $$;

-- ---------------------------------------------------------------- 2. accepting an event
select set_config('test.hash', repeat('ab', 32), true);
do $$
declare r record; first_id uuid;
begin
  select * into r from private.accept_webhook_event('test_hook', 'evt-1', 'message', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, 'EXT-A', current_setting('test.hash'), '{"n":1}'::jsonb, now());
  if r.inserted is distinct from true then raise exception 'first delivery must be inserted'; end if;
  first_id := r.event_id;
  -- the same event again (a retry by the provider): same id, nothing new
  select * into r from private.accept_webhook_event('test_hook', 'evt-1', 'message', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, 'EXT-A', current_setting('test.hash'), '{"n":1}'::jsonb, now());
  if r.inserted is distinct from false or r.event_id is distinct from first_id then raise exception 'a duplicate must return the first row and inserted = false'; end if;
  -- an event for shop B and an unresolved one
  perform private.accept_webhook_event('test_hook', 'evt-2', 'message', 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, 'EXT-B', current_setting('test.hash'), '{"n":2}'::jsonb, null);
  perform private.accept_webhook_event('test_hook', 'evt-unresolved', 'message', null, null, 'EXT-UNKNOWN', current_setting('test.hash'), '{"n":3}'::jsonb, null);
end $$;
reset role;
do $$ begin
  if (select count(*) from private.webhook_events where provider_key = 'test_hook') <> 3 then raise exception 'three rows expected (duplicate must not add one)'; end if;
  if (select count(*) from private.webhook_events where shop_id is null) <> 1 then raise exception 'one unresolved row expected'; end if;
end $$;

set local role app_api;
select set_config('app.actor_type', 'system', true);
-- wrong pairings are refused by the database itself
select pg_temp.expect_error(format($q$select * from private.accept_webhook_event('test_hook', 'bad-1', 't', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', %L, null, %L, '{}', null)$q$, current_setting('test.shop_b'), current_setting('test.hash')), '42501'); -- account of A, shop B
select pg_temp.expect_error(format($q$select * from private.accept_webhook_event('test_hook', 'bad-2', 't', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', null, null, %L, '{}', null)$q$, current_setting('test.hash')), '42501'); -- account without shop
select pg_temp.expect_error(format($q$select * from private.accept_webhook_event('test_hook', 'bad-3', 't', null, %L, null, %L, '{}', null)$q$, current_setting('test.shop_a'), current_setting('test.hash')), '42501'); -- shop without account
select pg_temp.expect_error(format($q$select * from private.accept_webhook_event('other_hook', 'bad-4', 't', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', %L, null, %L, '{}', null)$q$, current_setting('test.shop_a'), current_setting('test.hash')), '42501'); -- wrong provider
select pg_temp.expect_error(format($q$select * from private.accept_webhook_event('test_hook', 'bad-5', 't', 'a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3', %L, null, %L, '{}', null)$q$, current_setting('test.shop_a'), current_setting('test.hash')), '42501'); -- pending account
-- value checks
select pg_temp.expect_error($q$select * from private.accept_webhook_event('test_hook', 'bad-6', 't', null, null, null, 'not-a-hash', '{}', null)$q$, '23514');
select pg_temp.expect_error(format($q$select * from private.accept_webhook_event('test_hook', '', 't', null, null, null, %L, '{}', null)$q$, current_setting('test.hash')), '23514');
select pg_temp.expect_error(format($q$select * from private.accept_webhook_event('Bad Key', 'x', 't', null, null, null, %L, '{}', null)$q$, current_setting('test.hash')), '23514');
reset role;

-- ---------------------------------------------------------------- 3. who may touch the table
set local role app_api;
select pg_temp.expect_error(format($q$insert into private.webhook_events (provider_key, dedupe_key, event_type, signature_verified, body_sha256, payload) values ('test_hook', 'direct', 't', true, %L, '{}')$q$, current_setting('test.hash')), '42501');
select pg_temp.expect_error($q$delete from private.webhook_events$q$, '42501');
select pg_temp.expect_error($q$update private.webhook_events set status = 'processed'$q$, '42501');
reset role;
set local role app_worker;
select pg_temp.expect_error($q$update private.webhook_events set payload = '{}'$q$, '42501');
select pg_temp.expect_error($q$select * from private.accept_webhook_event('test_hook', 'w', 't', null, null, null, repeat('a', 64), '{}', null)$q$, '42501');
select pg_temp.expect_error($q$select * from private.resolve_integration_account('test_hook', 'EXT-A')$q$, '42501');
reset role;
set local role anon;
select pg_temp.expect_error($q$select * from private.webhook_events$q$, '42501');
select pg_temp.expect_error($q$select * from private.claim_webhook_events(1)$q$, '42501');
reset role;
set local role authenticated;
select pg_temp.expect_error($q$select * from private.webhook_events$q$, '42501');
select pg_temp.expect_error($q$select * from private.accept_webhook_event('test_hook', 'a', 't', null, null, null, repeat('a', 64), '{}', null)$q$, '42501');
reset role;

-- ---------------------------------------------------------------- 4. row level security for the shop-scoped roles
set local role app_api;
select set_config('app.actor_type', 'system', true);
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin
  if (select count(*) from private.webhook_events) <> 1 then raise exception 'shop A must see exactly its own event (not B''s, not the unresolved one)'; end if;
  -- the only allowed update: blanking the payload (a deletion request)
  update private.webhook_events set payload = '{}'::jsonb, payload_purged_at = now();
  if (select count(*) from private.webhook_events where payload_purged_at is not null) <> 1 then raise exception 'blanking failed'; end if;
end $$;
select pg_temp.expect_error($q$update private.webhook_events set status = 'dead'$q$, '42501');
select pg_temp.expect_error($q$update private.webhook_events set payload = '{"x":1}'::jsonb$q$, '23514'); -- a purged row must stay blank
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin
  if (select count(*) from private.webhook_events) <> 1 then raise exception 'shop B must see exactly one event'; end if;
  update private.webhook_events set payload = '{}'::jsonb, payload_purged_at = now() where dedupe_key = 'evt-2';
  if (select count(*) from private.webhook_events where payload_purged_at is not null) <> 1 then raise exception 'shop B blanked its own event only (A had been blanked before)'; end if;
end $$;
select set_config('app.shop_id', '', true);
do $$ begin
  if exists (select 1 from private.webhook_events) then raise exception 'no shop in the context must mean no rows'; end if;
end $$;
reset role;
do $$ begin
  -- shop A's event was blanked by shop A, shop B's still holds its payload: B could not touch A's row
  if (select payload_purged_at is null from private.webhook_events where dedupe_key = 'evt-1') then raise exception 'shop A event should be blank'; end if;
end $$;

-- ---------------------------------------------------------------- 5. the worker: claim, complete, fail, dead
set local role app_worker;
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', '', true);
do $$
declare n integer;
begin
  select count(*) into n from private.claim_webhook_events(10, 60, 3);
  if n <> 2 then raise exception 'two resolved events must be claimed (the unresolved one never), got %', n; end if;
  select count(*) into n from private.claim_webhook_events(10, 60, 3);
  if n <> 0 then raise exception 'leased events must not be claimed again, got %', n; end if;
end $$;
select pg_temp.expect_error($q$select * from private.claim_webhook_events(0)$q$, '22023');
select pg_temp.expect_error($q$select * from private.claim_webhook_events(10, 1)$q$, '22023');
reset role;

do $$
declare id_a uuid; id_b uuid;
begin
  select id into id_a from private.webhook_events where dedupe_key = 'evt-1';
  select id into id_b from private.webhook_events where dedupe_key = 'evt-2';
  if (select status || attempts::text from private.webhook_events where id = id_a) <> 'processing1' then raise exception 'claimed event must be processing with 1 attempt'; end if;
  perform set_config('test.evt_a', id_a::text, true);
  perform set_config('test.evt_b', id_b::text, true);
end $$;

set local role app_worker;
do $$
declare s text;
begin
  if not private.complete_webhook_event(current_setting('test.evt_a')::uuid) then raise exception 'the leaseholder must complete'; end if;
  if private.complete_webhook_event(current_setting('test.evt_a')::uuid) then raise exception 'a second completion must change nothing'; end if;
  if private.fail_webhook_event(current_setting('test.evt_a')::uuid, 'late', 10) <> 'ignored' then raise exception 'failing a finished event must be ignored'; end if;
  s := private.fail_webhook_event(current_setting('test.evt_b')::uuid, 'provider down', 60);
  if s <> 'failed' then raise exception 'a first failure retries, got %', s; end if;
  if (select count(*) from private.claim_webhook_events(10, 60, 3)) <> 0 then raise exception 'a failed event must wait for its retry time'; end if;
end $$;
reset role;

-- time passes: the retry is due; second attempt fails, third attempt reaches the maximum (3) and is dead
update private.webhook_events set next_attempt_at = now() - interval '1 second' where id = current_setting('test.evt_b')::uuid;
set local role app_worker;
do $$
declare s text;
begin
  if (select count(*) from private.claim_webhook_events(10, 60, 3)) <> 1 then raise exception 'the due retry must be claimed'; end if;
  s := private.fail_webhook_event(current_setting('test.evt_b')::uuid, 'again', 0, false, 3);
  if s <> 'failed' then raise exception 'second failure still retries, got %', s; end if;
  if (select count(*) from private.claim_webhook_events(10, 60, 3)) <> 1 then raise exception 'zero delay: claimable at once'; end if;
  s := private.fail_webhook_event(current_setting('test.evt_b')::uuid, 'again', 0, false, 3);
  if s <> 'dead' then raise exception 'the third failure with a maximum of 3 attempts must be dead, got %', s; end if;
  if (select count(*) from private.claim_webhook_events(10, 60, 3)) <> 0 then raise exception 'a dead event is never claimed'; end if;
end $$;
reset role;

-- a lease that runs out too many times ends dead; a lease that ran out once is claimed again
insert into private.webhook_events (provider_key, dedupe_key, event_type, integration_account_id, shop_id, signature_verified, body_sha256, payload, status, attempts, locked_until)
values ('test_hook', 'stuck-1', 't', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, true, repeat('cd', 32), '{"n":9}', 'processing', 1, now() - interval '1 minute'),
       ('test_hook', 'stuck-3', 't', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, true, repeat('cd', 32), '{"n":9}', 'processing', 3, now() - interval '1 minute');
set local role app_worker;
do $$ begin
  if (select count(*) from private.claim_webhook_events(10, 60, 3)) <> 1 then raise exception 'only the lease with attempts left is claimed again'; end if;
end $$;
reset role;
do $$ begin
  if (select status from private.webhook_events where dedupe_key = 'stuck-3') <> 'dead' then raise exception 'a lease that ran out at the maximum must be dead'; end if;
  if (select attempts from private.webhook_events where dedupe_key = 'stuck-1') <> 2 then raise exception 'a reclaimed lease counts as an attempt'; end if;
end $$;

-- a permanent failure is dead at once
update private.webhook_events set status = 'processing', attempts = 1, locked_until = now() + interval '1 minute' where dedupe_key = 'stuck-1';
select set_config('test.stuck_1', (select id::text from private.webhook_events where dedupe_key = 'stuck-1'), true); -- read as owner: the worker role only sees rows of its own shop context
set local role app_worker;
do $$ begin
  if private.fail_webhook_event(current_setting('test.stuck_1')::uuid, 'cannot parse', 0, true) <> 'dead' then raise exception 'permanent must be dead'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 6. retention
update private.webhook_events set status = 'processed', processed_at = now() - interval '100 days' where dedupe_key = 'stuck-1';
update private.webhook_events set payload = '{"keep":"me"}', payload_purged_at = null where dedupe_key = 'evt-1';
update private.webhook_events set status = 'processed', processed_at = now() where dedupe_key = 'evt-1';
insert into private.webhook_events (provider_key, dedupe_key, event_type, integration_account_id, shop_id, signature_verified, body_sha256, payload, status, received_at)
values ('test_hook', 'old-waiting', 't', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, true, repeat('ef', 32), '{"wait":1}', 'accepted', now() - interval '200 days');
set local role app_worker;
select pg_temp.expect_error($q$select private.purge_webhook_payloads(3)$q$, '22023');
do $$ begin
  if private.purge_webhook_payloads(90) < 1 then raise exception 'an old finished event must be blanked'; end if;
end $$;
reset role;
do $$ begin
  if (select payload from private.webhook_events where dedupe_key = 'stuck-1') <> '{}'::jsonb then raise exception 'old processed payload must be blank'; end if;
  if (select payload_purged_at is null from private.webhook_events where dedupe_key = 'stuck-1') then raise exception 'purge time must be set'; end if;
  if (select payload from private.webhook_events where dedupe_key = 'evt-1') = '{}'::jsonb then raise exception 'a recent event must keep its payload'; end if;
  if (select payload from private.webhook_events where dedupe_key = 'old-waiting') = '{}'::jsonb then raise exception 'an event still waiting must keep its payload however old'; end if;
end $$;

-- ---------------------------------------------------------------- 7. deleting a shop deletes its events (and only its own)
do $$
declare before_a integer; unresolved integer;
begin
  select count(*) into unresolved from private.webhook_events where shop_id is null;
  delete from public.shops where id = current_setting('test.shop_b')::uuid;
  if exists (select 1 from private.webhook_events where shop_id = current_setting('test.shop_b')::uuid) then raise exception 'events of a deleted shop must go with it'; end if;
  if (select count(*) from private.webhook_events where shop_id is null) <> unresolved then raise exception 'unresolved events do not belong to a shop and stay'; end if;
  if not exists (select 1 from private.webhook_events where shop_id = current_setting('test.shop_a')::uuid) then raise exception 'shop A events must stay'; end if;
end $$;

rollback;
