-- Phase 8A: checks for ai_agents, ai_tool_grants, ai_budgets, ai_kill_switches, private.admin_users,
-- private.ai_is_blocked, the human-only guards and the role app_platform_ai.
-- Run by hand against a LOCAL Supabase database, after the six migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_governance.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE codes: 42501 permission or row security, 23514 check, 23505 unique, CD020 not a human, CD021 agent
-- identity change, CD022 grant does not match its agent).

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

-- Two users, two shops ---------------------------------------------------------------------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test8a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test8a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. Permissions ---------------------------------------------------------------------------------------------
do $$
begin
  if (select count(*) from public.permissions where key in ('ai.use', 'ai.approve')) <> 2 then raise exception 'ai.use and ai.approve must exist'; end if;
  if exists (select 1 from public.permissions where key like 'platform%') then raise exception 'platform permissions must not be database rows'; end if;
  if (select count(*) from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.shop_id is null and r.key in ('owner', 'admin') and rp.permission_key in ('ai.use', 'ai.approve')) <> 4 then
    raise exception 'owner and admin must hold ai.use and ai.approve';
  end if;
  if exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.shop_id is null and r.key in ('staff', 'rider') and rp.permission_key in ('ai.use', 'ai.approve', 'ai.manage')) then
    raise exception 'staff and rider must not hold AI permissions by default';
  end if;
end $$;

-- 2. The platform agent exists from the start, switched off and read-only --------------------------------------
do $$
declare n int;
begin
  select count(*) into n from public.ai_agents where scope_type = 'platform' and kind = 'company_assistant' and status = 'disabled' and autonomy_level = 0 and shop_id is null;
  if n <> 1 then raise exception 'the platform agent must exist once, disabled, level 0 (found %)', n; end if;
end $$;

-- 3. Table rules (as the owner, acting as a human) ---------------------------------------------------------------------
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$insert into public.ai_agents (scope_type, shop_id, kind) values ('shop', current_setting('test.shop_a')::uuid, 'company_assistant')$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_agents (scope_type, shop_id, kind) values ('platform', null, 'merchant_assistant')$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_agents (scope_type, shop_id, kind) values ('shop', null, 'merchant_assistant')$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_agents (scope_type, shop_id, kind, autonomy_level) values ('shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 4)$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_agents (scope_type, shop_id, kind) values ('platform', null, 'company_assistant')$q$, '23505');

-- the identity of an agent never changes, not even for a human (owner role here: column grants do not apply)
select pg_temp.expect_error($q$update public.ai_agents set kind = 'customer_chat' where scope_type = 'platform'$q$, 'CD021');

-- 4. app_api as a human in shop A -------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.ai_agents (scope_type, shop_id, kind, status, autonomy_level) values ('shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 1);
insert into public.ai_agents (scope_type, shop_id, kind, status, autonomy_level) values ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'active', 1);
select pg_temp.expect_error($q$insert into public.ai_agents (scope_type, shop_id, kind) values ('shop', current_setting('test.shop_b')::uuid, 'merchant_assistant')$q$, '42501');
select pg_temp.expect_error($q$insert into public.ai_agents (scope_type, shop_id, kind) values ('platform', null, 'company_assistant')$q$, '42501');
select pg_temp.expect_error($q$update public.ai_agents set shop_id = current_setting('test.shop_b')::uuid where kind = 'merchant_assistant'$q$, '42501');
select pg_temp.expect_error($q$update public.ai_agents set kind = 'customer_chat' where kind = 'merchant_assistant'$q$, '42501');
select pg_temp.expect_error($q$delete from public.ai_agents$q$, '42501');
update public.ai_agents set autonomy_level = 2, config_version = config_version + 1 where kind = 'merchant_assistant';
-- the platform agent is invisible to a shop-scoped role
do $$ begin
  if exists (select 1 from public.ai_agents where scope_type = 'platform') then raise exception 'platform agent visible to app_api'; end if;
  if (select count(*) from public.ai_agents) <> 2 then raise exception 'shop A should see its two agents'; end if;
end $$;

-- 5. Only a human may change grants, budgets, kill switches and agents ---------------------------------------------------
do $$
declare v_agent uuid;
begin
  select id into v_agent from public.ai_agents where kind = 'merchant_assistant';
  perform set_config('test.agent_a', v_agent::text, true);
end $$;

-- 5a. grants: human OK, forged agent id refused, not a human refused
insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id, enabled)
values (current_setting('test.agent_a')::uuid, 'shop.sales_summary', 'shop', current_setting('test.shop_a')::uuid, true);
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id) values (current_setting('test.agent_a')::uuid, 'shop.other_tool', 'shop', current_setting('test.shop_b')::uuid)$q$, 'CD022');
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id) values (current_setting('test.agent_a')::uuid, 'BadKey', 'shop', current_setting('test.shop_a')::uuid)$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id, limits) values (current_setting('test.agent_a')::uuid, 'shop.other_tool', 'shop', current_setting('test.shop_a')::uuid, '[]'::jsonb)$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id) values (gen_random_uuid(), 'shop.other_tool', 'shop', current_setting('test.shop_a')::uuid)$q$, 'CD022');
-- a grant must copy the scope and shop of its agent (the guard trigger runs before the row policy)
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id) values (current_setting('test.agent_a')::uuid, 'shop.other_tool', 'platform', null)$q$, 'CD022');

-- 5b. budgets
insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps)
values ('shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'day', 1000000, 100000, 8);
select pg_temp.expect_error($q$insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values ('shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'day', 1000000, 100000, 8)$q$, '23505');
select pg_temp.expect_error($q$insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'month', 100, 200, 8)$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values ('shop', current_setting('test.shop_a')::uuid, 'company_assistant', 'month', 100, 10, 8)$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'month', 100, 10, 99)$q$, '23514');

-- 5c. kill switches
insert into public.ai_kill_switches (scope_type, shop_id, reason, set_by)
values ('shop', current_setting('test.shop_a')::uuid, 'owner pressed pause', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select pg_temp.expect_error($q$insert into public.ai_kill_switches (scope_type, shop_id, target, reason) values ('shop', current_setting('test.shop_a')::uuid, 'everything', 'x')$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_kill_switches (scope_type, shop_id, target, reason) values ('platform', null, 'everything', 'a shop must not set platform switches')$q$, '42501');
select pg_temp.expect_error($q$insert into public.ai_kill_switches (scope_type, shop_id, reason) values ('shop', current_setting('test.shop_b')::uuid, 'not my shop')$q$, '42501');

-- 5d. NOT a human: an AI run, a job, or no actor at all
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.ai_agents set autonomy_level = 3$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_agents set status = 'paused'$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_tool_grants set enabled = false$q$, 'CD020');
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id) values (current_setting('test.agent_a')::uuid, 'shop.more', 'shop', current_setting('test.shop_a')::uuid)$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_budgets set limit_micros = limit_micros * 10$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_kill_switches set state = 'released'$q$, 'CD020');
select pg_temp.expect_error($q$insert into public.ai_kill_switches (scope_type, shop_id, tool_key, reason) values ('shop', current_setting('test.shop_a')::uuid, 'shop.sales_summary', 'x')$q$, 'CD020');
select set_config('app.actor_type', '', true);
select pg_temp.expect_error($q$update public.ai_agents set autonomy_level = 3$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_budgets set limit_micros = limit_micros * 10$q$, 'CD020');

-- a job may switch an agent OFF, never on, never change its level
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.ai_agents set status = 'active'$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_agents set status = 'paused', autonomy_level = 3 where kind = 'merchant_assistant'$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_tool_grants set enabled = false$q$, 'CD020');
select pg_temp.expect_error($q$update public.ai_kill_switches set state = 'released'$q$, 'CD020');
reset role;

-- the job role: pause and block work, as designed (automatic pause, docs/05 section 13 item 6)
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
update public.ai_agents set status = 'paused' where kind = 'merchant_assistant';
insert into public.ai_kill_switches (scope_type, shop_id, agent_kind, reason) values ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'automatic pause: cost anomaly');
select pg_temp.expect_error($q$update public.ai_agents set autonomy_level = 0$q$, '42501'); -- no column grant for autonomy_level
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id) values (current_setting('test.agent_a')::uuid, 'shop.x_tool', 'shop', current_setting('test.shop_a')::uuid)$q$, '42501');
select pg_temp.expect_error($q$insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'month', 100, 10, 8)$q$, '42501');
select pg_temp.expect_error($q$delete from public.ai_kill_switches$q$, '42501');
do $$ begin
  if (select status from public.ai_agents where kind = 'merchant_assistant') <> 'paused' then raise exception 'the job should have paused the agent'; end if;
  if (select count(*) from public.ai_tool_grants) <> 1 then raise exception 'worker should read the grant'; end if;
end $$;
reset role;

-- 6. Shop B sees nothing of shop A, whatever it asks ------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$ begin
  if exists (select 1 from public.ai_agents) or exists (select 1 from public.ai_tool_grants) or exists (select 1 from public.ai_budgets) or exists (select 1 from public.ai_kill_switches) then
    raise exception 'shop B can see AI governance rows of shop A';
  end if;
end $$;
-- forged agent id: shop B names the agent of shop A in a grant
select pg_temp.expect_error($q$insert into public.ai_tool_grants (agent_id, tool_key, scope_type, shop_id) values (current_setting('test.agent_a')::uuid, 'shop.sales_summary', 'shop', current_setting('test.shop_b')::uuid)$q$, 'CD022');
-- shop B pauses its own agent: fine
insert into public.ai_agents (scope_type, shop_id, kind, status) values ('shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active');
reset role;

-- 7. private.ai_is_blocked ---------------------------------------------------------------------------------------------------
create function pg_temp.blocked(p_role text, p_ctx_shop uuid, p_user uuid, p_ask_shop uuid, p_kind text, p_tool text) returns boolean
language plpgsql as $$
declare r boolean;
begin
  perform set_config('app.user_id', coalesce(p_user::text, ''), true);
  perform set_config('app.shop_id', coalesce(p_ctx_shop::text, ''), true);
  execute format('set local role %I', p_role);
  select private.ai_is_blocked(p_ask_shop, p_kind, p_tool) into r;
  reset role;
  return r;
end $$;

do $$
declare a uuid := current_setting('test.shop_a')::uuid; b uuid := current_setting('test.shop_b')::uuid;
        ua uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; ub uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
begin
  -- shop A has a whole-shop switch (section 5c) and an automatic switch for customer_chat (section 5d)
  if not pg_temp.blocked('app_api', a, ua, a, 'merchant_assistant', null) then raise exception 'shop-wide switch of A must block'; end if;
  if pg_temp.blocked('app_api', b, ub, b, 'merchant_assistant', 'shop.sales_summary') then raise exception 'shop B must not be blocked by shop A switches'; end if;
  if not pg_temp.blocked('app_api', a, ua, a, 'bogus_kind', null) then raise exception 'unknown agent kind must fail closed'; end if;
  if not pg_temp.blocked('app_api', a, ua, a, null, null) then raise exception 'null agent kind must fail closed'; end if;
  -- asking about another shop than the transaction's own shop fails closed, even though shop B is NOT blocked
  if not pg_temp.blocked('app_api', a, ua, b, 'merchant_assistant', 'shop.sales_summary') then raise exception 'a question about another shop must answer blocked'; end if;
end $$;

-- platform level switches, set by the owner role (no backend role may create them)
select set_config('app.actor_type', 'user', true);
insert into public.ai_kill_switches (scope_type, shop_id, target, agent_kind, reason) values ('platform', null, 'all_shops', 'customer_chat', 'provider incident');
do $$
declare a uuid := current_setting('test.shop_a')::uuid; b uuid := current_setting('test.shop_b')::uuid;
        ub uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
begin
  if not pg_temp.blocked('app_api', b, ub, b, 'customer_chat', null) then raise exception 'all_shops switch must block customer_chat in shop B'; end if;
  if pg_temp.blocked('app_api', b, ub, b, 'merchant_assistant', null) then raise exception 'all_shops switch for customer_chat must not block merchant_assistant'; end if;
  if pg_temp.blocked('app_api', null, ub, null, 'company_assistant', null) then raise exception 'all_shops must not block the platform agent'; end if;
end $$;
insert into public.ai_kill_switches (scope_type, shop_id, target, reason) values ('platform', null, 'platform', 'platform agent off');
do $$
begin
  if not pg_temp.blocked('app_api', null, null, null, 'company_assistant', null) then raise exception 'platform switch must block the platform agent'; end if;
end $$;
-- releasing a switch (as a human) unblocks
update public.ai_kill_switches set state = 'released' where target = 'platform';
do $$
begin
  if pg_temp.blocked('app_api', null, null, null, 'company_assistant', null) then raise exception 'a released switch must not block'; end if;
end $$;
-- a tool level switch blocks only that tool
insert into public.ai_kill_switches (scope_type, shop_id, tool_key, reason)
values ('shop', current_setting('test.shop_b')::uuid, 'shop.apply_discount', 'tool misbehaving');
do $$
declare b uuid := current_setting('test.shop_b')::uuid; ub uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
begin
  if not pg_temp.blocked('app_api', b, ub, b, 'merchant_assistant', 'shop.apply_discount') then raise exception 'tool switch must block that tool'; end if;
  if pg_temp.blocked('app_api', b, ub, b, 'merchant_assistant', 'shop.sales_summary') then raise exception 'tool switch must not block other tools'; end if;
  if pg_temp.blocked('app_api', b, ub, b, 'merchant_assistant', null) then raise exception 'tool switch must not block a call without a tool'; end if;
end $$;

-- 8. private.admin_users: closed to every backend role --------------------------------------------------------------------------
insert into private.admin_users (user_id, role) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'support');
select pg_temp.expect_error($q$insert into private.admin_users (user_id, role) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'wizard')$q$, '23514');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update private.admin_users set role = 'super_admin'$q$, 'CD020');
select set_config('app.actor_type', 'user', true);
set local role app_api;
select pg_temp.expect_error($q$select 1 from private.admin_users$q$, '42501');
reset role;
set local role app_worker;
select pg_temp.expect_error($q$select 1 from private.admin_users$q$, '42501');
reset role;

-- 9. app_platform_ai: no privilege on any table, no way into tenant or private data -----------------------------------------------
do $$
declare t record; p text;
begin
  if exists (select 1 from pg_roles where rolname = 'app_platform_ai' and (rolsuper or rolbypassrls or rolcanlogin or rolinherit)) then
    raise exception 'app_platform_ai must be nologin, noinherit, nosuper, nobypassrls';
  end if;
  for t in
    select format('%I.%I', n.nspname, c.relname) as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege('app_platform_ai', t.name, p) then raise exception 'app_platform_ai has % on %', p, t.name; end if;
    end loop;
  end loop;
  if has_schema_privilege('app_platform_ai', 'private', 'USAGE') then raise exception 'app_platform_ai can use schema private'; end if;
  if not has_schema_privilege('app_platform_ai', 'platform_ops', 'USAGE') or not has_schema_privilege('app_platform_ai', 'platform_agg', 'USAGE') then
    raise exception 'app_platform_ai must be able to use platform_ops and platform_agg';
  end if;
  if exists (select 1 from information_schema.tables where table_schema in ('platform_ops', 'platform_agg') and table_type = 'BASE TABLE') then
    raise exception 'platform_ops and platform_agg hold views only';
  end if;
end $$;
set local role app_platform_ai;
select pg_temp.expect_error($q$select 1 from public.shops$q$, '42501');
select pg_temp.expect_error($q$select 1 from public.ai_agents$q$, '42501');
select pg_temp.expect_error($q$select 1 from public.audit_logs$q$, '42501');
select pg_temp.expect_error($q$select 1 from private.integration_credentials$q$, '42501');
select pg_temp.expect_error($q$select 1 from private.admin_users$q$, '42501');
reset role;

do $$ begin raise notice 'ai_governance.sql: all checks passed'; end $$;
rollback;
