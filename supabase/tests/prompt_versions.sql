-- Phase 25A: checks for prompt versions, evaluation runs, the state machine, the approval gate and the active prompt reader.
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/prompt_versions.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 permission or row security, 23514 check, CD020 not a human, CD030 not the runner, CD031 bad run,
-- CD032 run frozen, CD033 bad draft or retire, CD034 frozen field, CD035 approval refused, CD036 move not allowed.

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

-- Three users: A (owner of shop A), B (owner of shop B), C (our platform admin) ----------------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test'),
       ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'c@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test25a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test25a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. Drafts: a human of the shop creates them; the number and the hash are ours -------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
do $$
declare v1 uuid; v2 uuid;
begin
  insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key, version, content_hash)
  values ('shop', current_setting('test.shop_a')::uuid, 't_reply', 'customer_chat', 'Be polite.', 'reply_v1', 99, repeat('0', 64))
  returning id into v1;
  insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key)
  values ('shop', current_setting('test.shop_a')::uuid, 't_reply', 'customer_chat', 'Be polite and short.', 'reply_v1')
  returning id into v2;
  perform set_config('test.v1', v1::text, true);
  perform set_config('test.v2', v2::text, true);
  if (select version from public.prompt_versions where id = v1) <> 1 or (select version from public.prompt_versions where id = v2) <> 2 then
    raise exception 'versions must be numbered 1, 2 by the database, whatever the caller sent';
  end if;
  if (select content_hash from public.prompt_versions where id = v1) <> encode(sha256(convert_to('Be polite.', 'UTF8')), 'hex') then
    raise exception 'the hash must be sha256 of the text, set by the database';
  end if;
  if (select created_by from public.prompt_versions where id = v1) <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' then
    raise exception 'created_by must be the signed-in person';
  end if;
end $$;

-- a new row must be a plain draft; only for its own shop; the company kind lives in platform scope only
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key, status) values ('shop', current_setting('test.shop_a')::uuid, 't_x', 'customer_chat', 'x', 'k', 'active')$q$, 'CD033');
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key) values ('shop', current_setting('test.shop_b')::uuid, 't_x', 'customer_chat', 'x', 'k')$q$, 'CD033');
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, task, agent_kind, content, output_schema_key) values ('platform', 't_x', 'customer_chat', 'x', 'k')$q$, 'CD033');
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key) values ('shop', current_setting('test.shop_a')::uuid, 't_x', 'company_assistant', 'x', 'k')$q$, '23514');
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key) values ('shop', current_setting('test.shop_a')::uuid, 'Bad Task', 'customer_chat', 'x', 'k')$q$, '23514');
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key) values ('shop', current_setting('test.shop_a')::uuid, 't_x', 'customer_chat', '', 'k')$q$, '23514');

-- an agent (or anything that is not a human) cannot write prompts
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key) values ('shop', current_setting('test.shop_a')::uuid, 't_x', 'customer_chat', 'x', 'k')$q$, 'CD020');
select pg_temp.expect_error($q$update public.prompt_versions set content = 'hacked' where id = current_setting('test.v1')::uuid$q$, 'CD020');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.prompt_versions set content = 'hacked' where id = current_setting('test.v1')::uuid$q$, 'CD020');
select set_config('app.actor_type', 'user', true);

-- editing a draft changes the hash with the text; the identity never changes
do $$
declare h1 text; h2 text;
begin
  select content_hash into h1 from public.prompt_versions where id = current_setting('test.v1')::uuid;
  update public.prompt_versions set content = 'Be polite, always.' where id = current_setting('test.v1')::uuid;
  select content_hash into h2 from public.prompt_versions where id = current_setting('test.v1')::uuid;
  if h1 = h2 or h2 <> encode(sha256(convert_to('Be polite, always.', 'UTF8')), 'hex') then raise exception 'the hash must follow the draft text'; end if;
end $$;
select pg_temp.expect_error($q$update public.prompt_versions set task = 't_other' where id = current_setting('test.v1')::uuid$q$, '42501');
select pg_temp.expect_error($q$update public.prompt_versions set content_hash = repeat('a', 64) where id = current_setting('test.v1')::uuid$q$, '42501');
select pg_temp.expect_error($q$delete from public.prompt_versions$q$, '42501');

-- 2. No shortcuts ---------------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$update public.prompt_versions set status = 'approved' where id = current_setting('test.v1')::uuid$q$, 'CD036');
select pg_temp.expect_error($q$update public.prompt_versions set status = 'active' where id = current_setting('test.v1')::uuid$q$, 'CD036');
select pg_temp.expect_error($q$update public.prompt_versions set status = 'retired', retired_reason = 'x' where id = current_setting('test.v1')::uuid$q$, 'CD036');
update public.prompt_versions set status = 'evaluating' where id = current_setting('test.v1')::uuid;
update public.prompt_versions set status = 'evaluating' where id = current_setting('test.v2')::uuid;
-- the text is frozen once it is submitted
select pg_temp.expect_error($q$update public.prompt_versions set content = 'sneaky' where id = current_setting('test.v1')::uuid$q$, 'CD034');
select pg_temp.expect_error($q$update public.prompt_versions set output_schema_key = 'other' where id = current_setting('test.v1')::uuid$q$, 'CD034');
-- no approval without a run
select pg_temp.expect_error($q$update public.prompt_versions set status = 'approved', approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approved_at = now() where id = current_setting('test.v1')::uuid$q$, 'CD035');
reset role;

-- 3. Evaluation runs: only the worker writes them -------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli) values (current_setting('test.v1')::uuid, 'shop', current_setting('test.shop_a')::uuid, repeat('a', 64), 'es1', repeat('b', 64), 900)$q$, '42501');
reset role;

set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
-- the worker cannot change prompt versions
select pg_temp.expect_error($q$update public.prompt_versions set status = 'draft' where id = current_setting('test.v1')::uuid$q$, '42501');
do $$
declare r1 uuid; r2 uuid; r3 uuid;
begin
  -- a run starts pending; the hash is copied from the version, whatever the caller sent
  insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli)
  values (current_setting('test.v1')::uuid, 'shop', current_setting('test.shop_a')::uuid, repeat('f', 64), 'es1', repeat('b', 64), 900)
  returning id into r1;
  if (select content_hash from public.prompt_eval_runs where id = r1) <> (select content_hash from public.prompt_versions where id = current_setting('test.v1')::uuid) then
    raise exception 'the run must carry the hash of the version';
  end if;
  insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli)
  values (current_setting('test.v2')::uuid, 'shop', current_setting('test.shop_a')::uuid, repeat('f', 64), 'es1', repeat('b', 64), 900)
  returning id into r2;
  perform set_config('test.run1', r1::text, true);
  perform set_config('test.run2', r2::text, true);
end $$;
-- a run cannot be created already passed, and not for a version that is not being evaluated
select pg_temp.expect_error($q$insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli, outcome, cases_total, cases_passed, score_milli, finished_at) values (current_setting('test.v1')::uuid, 'shop', current_setting('test.shop_a')::uuid, repeat('a', 64), 'es1', repeat('b', 64), 900, 'passed', 10, 10, 1000, now())$q$, 'CD032');
select pg_temp.expect_error($q$insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli) values (gen_random_uuid(), 'shop', current_setting('test.shop_a')::uuid, repeat('a', 64), 'es1', repeat('b', 64), 900)$q$, 'CD031');
-- fake passes are refused by the table itself: no cases, or a score under the threshold
select pg_temp.expect_error($q$update public.prompt_eval_runs set outcome = 'passed', cases_total = 0, cases_passed = 0, score_milli = 1000, finished_at = now() where id = current_setting('test.run1')::uuid$q$, '23514');
select pg_temp.expect_error($q$update public.prompt_eval_runs set outcome = 'passed', cases_total = 10, cases_passed = 8, score_milli = 800, finished_at = now() where id = current_setting('test.run1')::uuid$q$, '23514');
-- run 2 fails, run 1 passes
update public.prompt_eval_runs set outcome = 'failed', cases_total = 10, cases_passed = 5, score_milli = 500, finished_at = now() where id = current_setting('test.run2')::uuid;
update public.prompt_eval_runs set outcome = 'passed', cases_total = 20, cases_passed = 19, score_milli = 950, finished_at = now() where id = current_setting('test.run1')::uuid;
-- a finished run is frozen
select pg_temp.expect_error($q$update public.prompt_eval_runs set score_milli = 1000 where id = current_setting('test.run1')::uuid$q$, 'CD032');
select pg_temp.expect_error($q$update public.prompt_eval_runs set outcome = 'passed', cases_total = 10, cases_passed = 10, score_milli = 1000, finished_at = now() where id = current_setting('test.run2')::uuid$q$, 'CD032');
reset role;

-- 4. The gate: approval needs a passed run of THIS version, and the signed-in approver --------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
-- run 2 (failed) cannot approve v2; run 1 (of v1) cannot approve v2; v1 cannot be approved by somebody else's name
select pg_temp.expect_error($q$update public.prompt_versions set status = 'approved', eval_run_id = current_setting('test.run2')::uuid, approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approved_at = now() where id = current_setting('test.v2')::uuid$q$, 'CD035');
select pg_temp.expect_error($q$update public.prompt_versions set status = 'approved', eval_run_id = current_setting('test.run1')::uuid, approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approved_at = now() where id = current_setting('test.v2')::uuid$q$, 'CD035');
select pg_temp.expect_error($q$update public.prompt_versions set status = 'approved', eval_run_id = current_setting('test.run1')::uuid, approved_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', approved_at = now() where id = current_setting('test.v1')::uuid$q$, 'CD035');
select pg_temp.expect_error($q$update public.prompt_versions set status = 'approved', eval_run_id = current_setting('test.run1')::uuid where id = current_setting('test.v1')::uuid$q$, 'CD035');
-- the proper approval
update public.prompt_versions set status = 'approved', eval_run_id = current_setting('test.run1')::uuid, approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approved_at = now()
where id = current_setting('test.v1')::uuid;
-- v2 goes back to draft after its failed run, and cannot be approved with a bad hash later
update public.prompt_versions set status = 'draft' where id = current_setting('test.v2')::uuid;
update public.prompt_versions set content = 'Be polite and short. Greet by name.' where id = current_setting('test.v2')::uuid;
select pg_temp.expect_error($q$update public.prompt_versions set output_schema_key = 'x', approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' where id = current_setting('test.v2')::uuid$q$, 'CD033');
update public.prompt_versions set status = 'evaluating' where id = current_setting('test.v2')::uuid;
reset role;

-- 5. Activation, replacement and rollback -----------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.prompt_versions set status = 'active' where id = current_setting('test.v1')::uuid;
do $$ begin
  if (select status from public.prompt_versions where id = current_setting('test.v1')::uuid) <> 'active' then raise exception 'v1 must be active'; end if;
  if (select activated_at from public.prompt_versions where id = current_setting('test.v1')::uuid) is null then raise exception 'activated_at must be set'; end if;
end $$;
-- the approval of an active version cannot be edited, and an active version cannot go back to approved or draft
select pg_temp.expect_error($q$update public.prompt_versions set approved_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' where id = current_setting('test.v1')::uuid$q$, 'CD034');
select pg_temp.expect_error($q$update public.prompt_versions set status = 'approved' where id = current_setting('test.v1')::uuid$q$, 'CD036');
select pg_temp.expect_error($q$update public.prompt_versions set status = 'draft' where id = current_setting('test.v1')::uuid$q$, 'CD036');
reset role;

-- v2 gets a passing run from the worker, then a human approves and activates it
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
declare r uuid;
begin
  insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli)
  values (current_setting('test.v2')::uuid, 'shop', current_setting('test.shop_a')::uuid, repeat('a', 64), 'es1', repeat('b', 64), 900)
  returning id into r;
  update public.prompt_eval_runs set outcome = 'passed', cases_total = 20, cases_passed = 20, score_milli = 1000, finished_at = now() where id = r;
  perform set_config('test.run3', r::text, true);
end $$;
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.prompt_versions set status = 'approved', eval_run_id = current_setting('test.run3')::uuid, approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approved_at = now()
where id = current_setting('test.v2')::uuid;
update public.prompt_versions set status = 'active' where id = current_setting('test.v2')::uuid;
do $$ begin
  if (select count(*) from public.prompt_versions where status = 'active') <> 1 then raise exception 'exactly one version may be active'; end if;
  if (select status from public.prompt_versions where id = current_setting('test.v1')::uuid) <> 'retired'
     or (select retired_reason from public.prompt_versions where id = current_setting('test.v1')::uuid) <> 'replaced' then
    raise exception 'v1 must be retired as replaced';
  end if;
  if (select previous_version_id from public.prompt_versions where id = current_setting('test.v2')::uuid) <> current_setting('test.v1')::uuid then
    raise exception 'v2 must remember v1 as the previous version';
  end if;
end $$;
-- ROLLBACK, one action: v1 comes back, v2 is retired as rolled back
update public.prompt_versions set status = 'active' where id = current_setting('test.v1')::uuid;
do $$ begin
  if (select status from public.prompt_versions where id = current_setting('test.v1')::uuid) <> 'active'
     or (select status from public.prompt_versions where id = current_setting('test.v2')::uuid) <> 'retired'
     or (select retired_reason from public.prompt_versions where id = current_setting('test.v2')::uuid) <> 'rolled_back' then
    raise exception 'rollback must activate v1 and retire v2 as rolled_back';
  end if;
  if (select count(*) from public.prompt_versions where status = 'active') <> 1 then raise exception 'exactly one version may be active after rollback'; end if;
end $$;
-- retiring needs a reason
select pg_temp.expect_error($q$update public.prompt_versions set status = 'retired' where id = current_setting('test.v1')::uuid$q$, 'CD033');
reset role;

-- 6. The reader: shared (platform) and shop prompts, by a worker in the right shop ------------------------------------
-- Platform rows are written here as the migration owner. The approver of a platform prompt must be an active admin.
select set_config('app.user_id', '', true);
select set_config('app.shop_id', '', true);
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'engineer', true, 'active');
select set_config('app.actor_type', '', true);
do $$
declare p uuid; r uuid;
begin
  insert into public.prompt_versions (scope_type, task, agent_kind, content, output_schema_key)
  values ('platform', 't_reply', 'customer_chat', 'Shared rules for every shop.', 'reply_v1') returning id into p;
  update public.prompt_versions set status = 'evaluating' where id = p;
  insert into public.prompt_eval_runs (prompt_version_id, scope_type, content_hash, eval_set_key, eval_set_hash, threshold_milli)
  values (p, 'platform', repeat('a', 64), 'es1', repeat('b', 64), 900) returning id into r;
  update public.prompt_eval_runs set outcome = 'passed', cases_total = 10, cases_passed = 10, score_milli = 1000, finished_at = now() where id = r;
  -- a person who is not an admin cannot approve a shared prompt
  begin
    update public.prompt_versions set status = 'approved', eval_run_id = r, approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approved_at = now() where id = p;
    raise exception 'a shop owner must not approve a shared prompt';
  exception when others then
    if sqlstate <> 'CD035' then raise; end if;
  end;
  update public.prompt_versions set status = 'approved', eval_run_id = r, approved_by = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', approved_at = now() where id = p;
  update public.prompt_versions set status = 'active' where id = p;
  perform set_config('test.pv', p::text, true);
end $$;
-- the company assistant kind exists only in platform scope
select pg_temp.expect_error($q$insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key) values ('shop', current_setting('test.shop_a')::uuid, 't_w', 'company_assistant', 'x', 'k')$q$, '23514');

set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
declare r jsonb;
begin
  r := private.ai_get_active_prompts(current_setting('test.shop_a')::uuid, 't_reply', 'customer_chat');
  if r->'shared'->>'content' <> 'Shared rules for every shop.' or r->'shared'->>'output_schema_key' <> 'reply_v1' then raise exception 'shared prompt missing: %', r; end if;
  if r->'shop'->>'content' <> 'Be polite, always.' then raise exception 'shop prompt (v1, rolled back to) missing: %', r; end if;
  -- an unknown task: both null
  r := private.ai_get_active_prompts(current_setting('test.shop_a')::uuid, 't_none', 'customer_chat');
  if r->'shared' <> 'null'::jsonb or r->'shop' <> 'null'::jsonb then raise exception 'unknown task must give nulls: %', r; end if;
  -- a foreign shop, an unknown kind, and a wrong shop and kind pairing: null (fail closed)
  if private.ai_get_active_prompts(current_setting('test.shop_b')::uuid, 't_reply', 'customer_chat') is not null then raise exception 'foreign shop must give null'; end if;
  if private.ai_get_active_prompts(current_setting('test.shop_a')::uuid, 't_reply', 'hacker') is not null then raise exception 'unknown kind must give null'; end if;
  if private.ai_get_active_prompts(null, 't_reply', 'customer_chat') is not null then raise exception 'a shop kind without a shop must give null'; end if;
  if private.ai_get_active_prompts(current_setting('test.shop_a')::uuid, 't_reply', 'company_assistant') is not null then raise exception 'the company kind with a shop must give null'; end if;
  -- the backend roles cannot read platform rows directly
  if (select count(*) from public.prompt_versions where scope_type = 'platform') <> 0 then raise exception 'platform rows must be invisible'; end if;
end $$;
reset role;

-- 7. Shop B: sees nothing of shop A, gets the shared prompt only, cannot reach or change A's versions -------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$ begin
  if (select count(*) from public.prompt_versions) <> 0 or (select count(*) from public.prompt_eval_runs) <> 0 then raise exception 'shop B must see no prompt rows'; end if;
  update public.prompt_versions set status = 'retired', retired_reason = 'x' where id = current_setting('test.v1')::uuid;
  if found then raise exception 'shop B must not update a version of shop A'; end if;
end $$;
select pg_temp.expect_error($q$select private.ai_get_active_prompts(current_setting('test.shop_b')::uuid, 't_reply', 'customer_chat')$q$, '42501');
reset role;

set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
declare r jsonb;
begin
  r := private.ai_get_active_prompts(current_setting('test.shop_b')::uuid, 't_reply', 'customer_chat');
  if r->'shared'->>'content' <> 'Shared rules for every shop.' or r->'shop' <> 'null'::jsonb then raise exception 'shop B must get the shared prompt and no shop prompt: %', r; end if;
end $$;
reset role;

-- 8. Migration 28: the run row records the prompt versions and the no_prompt status --------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, shared_prompt_id, shop_prompt_id, is_repair)
values ('p1', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 't_text', 'bad_output', gen_random_uuid(), gen_random_uuid(), false),
       ('p2', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 't_text', 'ok', gen_random_uuid(), null, true);
insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, error_reason)
values ('p3', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 't_text', 'no_prompt', 'no_shared_prompt');
select pg_temp.expect_error($q$insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status) values ('p4', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 'r', 'no_prompts')$q$, '23514');
do $$ begin
  if (select count(*) from public.ai_runs where is_repair) <> 1 then raise exception 'exactly one repair row expected'; end if;
  if exists (select 1 from public.ai_runs where status = 'no_prompt' and (shared_prompt_id is not null or is_repair)) then raise exception 'unexpected values on the no_prompt row'; end if;
end $$;
reset role;

rollback;
