-- Phase 8: the tenant isolation suite (database part). Run by hand against a LOCAL Supabase database, after
-- all migrations, and after EVERY later phase (brief 3.11):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/isolation_suite.sql
-- It is catalog driven: it lists every table in the public and private schemas and FAILS when one is not in
-- the registry below, so a new table cannot ship without a classification. The registry block must equal
-- backend/src/isolation/registry.ts (a CI text test checks that). Runs in one transaction and rolls back.
-- Written without a database: NOT run yet. Expect small fixes on the first run.
--
-- Kinds: reference, user, shop_root, role, tenant, platform (see registry.ts).

begin;

create temp table iso_registry (table_name text primary key, kind text not null, client_read boolean not null) on commit drop;
grant select on iso_registry to public;

-- registry:begin
insert into iso_registry (table_name, kind, client_read) values
  ('public.countries', 'reference', true),
  ('public.currencies', 'reference', true),
  ('public.languages', 'reference', true),
  ('public.permissions', 'reference', true),
  ('public.profiles', 'user', true),
  ('public.shops', 'shop_root', true),
  ('public.roles', 'role', true),
  ('public.role_permissions', 'role', true),
  ('public.memberships', 'tenant', true),
  ('public.audit_logs', 'tenant', false),
  ('public.integration_accounts', 'tenant', false),
  ('public.whatsapp_templates', 'tenant', false),
  ('public.notifications', 'tenant', false),
  ('public.notification_read_marks', 'tenant', false),
  ('public.notification_preferences', 'tenant', false),
  ('public.notification_endpoints', 'tenant', false),
  ('public.notification_deliveries', 'tenant', false),
  ('private.integration_credentials', 'tenant', false),
  ('public.ai_agents', 'tenant', false),
  ('public.ai_tool_grants', 'tenant', false),
  ('public.ai_budgets', 'tenant', false),
  ('public.ai_kill_switches', 'tenant', false),
  ('public.ai_providers', 'platform', false),
  ('public.ai_models', 'platform', false),
  ('public.ai_routes', 'platform', false),
  ('public.platform_cost_entries', 'platform', false),
  ('public.platform_reports', 'platform', false),
  ('public.platform_ai_runs', 'platform', false),
  ('public.feature_flags', 'platform', false),
  ('public.feature_flag_changes', 'platform', false),
  ('public.billing_admin_changes', 'platform', false),
  ('public.ai_admin_changes', 'platform', false),
  ('public.ai_staff_holds', 'platform', false),
  ('public.shop_suspensions', 'platform', false),
  ('public.shop_suspension_changes', 'platform', false),
  ('public.dead_letter_retries', 'platform', false),
  ('public.support_access_grants', 'platform', false),
  ('public.support_access_log', 'platform', false),
  ('public.billing_plan_prices', 'platform', false),
  ('public.billing_events', 'platform', false),
  ('public.topup_packs', 'platform', false),
  ('private.health_alert_sends', 'platform', false),
  ('private.ai_fx_rates', 'platform', false),
  ('private.account_deletion_requests', 'platform', false),
  ('public.ai_runs', 'tenant', false),
  ('public.ai_agent_runs', 'tenant', false),
  ('public.ai_tool_calls', 'tenant', false),
  ('public.ai_assistant_threads', 'tenant', false),
  ('public.ai_assistant_messages', 'tenant', false),
  ('public.ai_memory_items', 'tenant', false),
  ('public.orders', 'tenant', false),
  ('public.order_items', 'tenant', false),
  ('public.order_events', 'tenant', false),
  ('public.cf_api_keys', 'tenant', false),
  ('public.cf_statement_lines', 'tenant', false),
  ('public.cf_number_series', 'tenant', false),
  ('public.cf_invoices', 'tenant', false),
  ('public.cf_invoice_lines', 'tenant', false),
  ('public.cf_accounts', 'tenant', false),
  ('public.cf_parties', 'tenant', false),
  ('public.cf_expenses', 'tenant', false),
  ('public.cf_journals', 'tenant', false),
  ('public.cf_entries', 'tenant', false),
  ('public.payments', 'tenant', false),
  ('public.payment_events', 'tenant', false),
  ('public.refunds', 'tenant', false),
  ('public.refund_events', 'tenant', false),
  ('public.returns', 'tenant', false),
  ('public.return_items', 'tenant', false),
  ('public.return_events', 'tenant', false),
  ('public.deliveries', 'tenant', false),
  ('public.delivery_events', 'tenant', false),
  ('public.delivery_jobs', 'tenant', false),
  ('public.booking_attempts', 'tenant', false),
  ('public.tracking_events', 'tenant', false),
  ('public.ai_action_proposals', 'tenant', false),
  ('public.ai_recommendations', 'tenant', false),
  ('public.ai_notes', 'tenant', false),
  ('public.followup_tasks', 'tenant', false),
  ('public.prompt_versions', 'tenant', false),
  ('public.prompt_eval_runs', 'tenant', false),
  ('public.shop_privacy_settings', 'tenant', false),
  ('public.consent_records', 'tenant', false),
  ('public.data_requests', 'tenant', false),
  ('public.shop_onboarding', 'tenant', false),
  ('private.request_keys', 'user', false),
  ('public.shop_settings', 'tenant', false),
  ('public.shop_languages', 'tenant', false),
  ('public.catalog_units', 'reference', true),
  ('public.catalog_categories', 'reference', true),
  ('public.catalog_attribute_defs', 'reference', true),
  ('public.couriers', 'reference', true),
  ('public.courier_provider_settings', 'reference', true),
  ('public.courier_serviceability', 'reference', true),
  ('public.courier_rate_cards', 'reference', true),
  ('public.shop_courier_rates', 'tenant', false),
  ('public.shop_courier_settings', 'tenant', false),
  ('public.shop_courier_reliability', 'tenant', false),
  ('public.shop_delivery_policies', 'tenant', false),
  ('public.delivery_quotes', 'tenant', false),
  ('public.courier_selections', 'tenant', false),
  ('public.delivery_exceptions', 'tenant', false),
  ('public.delivery_exception_advice', 'tenant', false),
  ('public.external_refs', 'tenant', false),
  ('public.plans', 'reference', false),
  ('public.shop_limit_overrides', 'tenant', false),
  ('public.subscriptions', 'tenant', false),
  ('public.subscription_payment_claims', 'tenant', false),
  ('public.usage_topups', 'tenant', false),
  ('public.usage_records', 'tenant', false),
  ('public.usage_rollups', 'tenant', false),
  ('public.email_addresses', 'tenant', false),
  ('public.shopify_order_exports', 'tenant', false),
  ('public.sms_messages', 'tenant', false),
  ('public.sms_settings', 'tenant', false),
  ('public.catalog_import_batches', 'tenant', false),
  ('public.inventory_levels', 'tenant', false),
  ('public.stock_reservations', 'tenant', false),
  ('public.inventory_movements', 'tenant', false),
  ('public.customers', 'tenant', false),
  ('public.customer_addresses', 'tenant', false),
  ('public.channel_identities', 'tenant', false),
  ('public.conversations', 'tenant', false),
  ('public.message_media', 'tenant', false),
  ('public.messages', 'tenant', false),
  ('public.products', 'tenant', false),
  ('public.product_variants', 'tenant', false),
  ('public.product_aliases', 'tenant', false),
  ('private.webhook_events', 'tenant', false),
  ('private.outbox_events', 'tenant', false),
  ('private.admin_users', 'platform', false);
-- registry:end

-- A. Completeness: every table is classified, every classified table exists ---------------------------
do $$
declare t text;
begin
  for t in
    select format('%I.%I', n.nspname, c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'p')
      and not exists (select 1 from iso_registry r where r.table_name = format('%I.%I', n.nspname, c.relname))
  loop
    raise exception 'table % is not in the isolation registry: classify it first', t;
  end loop;
  for t in select table_name from iso_registry where to_regclass(table_name) is null loop
    raise exception 'registry lists % but it does not exist', t;
  end loop;
end $$;

-- B. Row level security is on for every table; platform tables have no shop column ------------------------
do $$
declare r record;
begin
  for r in select table_name, kind from iso_registry loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(r.table_name)) then
      raise exception 'row level security is OFF on %', r.table_name;
    end if;
    if r.kind = 'platform' and exists (
      select 1 from pg_attribute where attrelid = to_regclass(r.table_name) and attname = 'shop_id' and not attisdropped
    ) then raise exception 'platform table % must not have shop_id', r.table_name; end if;
    if r.kind = 'tenant' and not exists (
      select 1 from pg_attribute where attrelid = to_regclass(r.table_name) and attname = 'shop_id' and not attisdropped
    ) then raise exception 'tenant table % must have shop_id', r.table_name; end if;
  end loop;
end $$;

-- C. Grants: anon nothing; authenticated read-only and only where registered; backend roles never TRUNCATE ----
do $$
declare r record; p text;
begin
  for r in select table_name, kind, client_read from iso_registry loop
    foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege('anon', r.table_name, p) then raise exception 'anon has % on %', p, r.table_name; end if;
      if p <> 'SELECT' and has_table_privilege('authenticated', r.table_name, p) then raise exception 'authenticated has % on %', p, r.table_name; end if;
      if p in ('TRUNCATE', 'REFERENCES', 'TRIGGER') then
        if has_table_privilege('app_api', r.table_name, p) then raise exception 'app_api has % on %', p, r.table_name; end if;
        if has_table_privilege('app_worker', r.table_name, p) then raise exception 'app_worker has % on %', p, r.table_name; end if;
      end if;
    end loop;
    if has_table_privilege('authenticated', r.table_name, 'SELECT') <> r.client_read then
      raise exception 'client read mismatch on %: registry says %', r.table_name, r.client_read;
    end if;
    if r.kind = 'platform' and (has_table_privilege('app_api', r.table_name, 'SELECT') or has_table_privilege('app_worker', r.table_name, 'SELECT')) then
      raise exception 'platform table % is readable by a shop-scoped backend role', r.table_name;
    end if;
  end loop;
end $$;

-- D. Test data: two users, two shops, one account, credential and audit row each ---------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test08', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test08', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);

select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.integration_accounts (id, shop_id, provider_type, provider_key) values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, 'channel', 'whatsapp');
insert into private.integration_credentials (integration_account_id, shop_id, ciphertext, nonce, wrapped_key, wrap_nonce, key_id, key_version)
values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, decode(repeat('11', 21), 'hex'), decode(repeat('22', 12), 'hex'), decode(repeat('33', 48), 'hex'), decode(repeat('44', 12), 'hex'), 'main', 1);
insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_a')::uuid, 'user', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'test.seed', 'shop');

select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
insert into public.integration_accounts (id, shop_id, provider_type, provider_key) values ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, 'channel', 'whatsapp');
insert into private.integration_credentials (integration_account_id, shop_id, ciphertext, nonce, wrapped_key, wrap_nonce, key_id, key_version)
values ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, decode(repeat('11', 21), 'hex'), decode(repeat('22', 12), 'hex'), decode(repeat('33', 48), 'hex'), decode(repeat('44', 12), 'hex'), 'main', 1);
insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_b')::uuid, 'user', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'test.seed', 'shop');
reset role;

-- as the migration role: a custom role of shop B, and a PLATFORM-scope audit row (no shop)
insert into public.roles (shop_id, key, name, is_system) values (current_setting('test.shop_b')::uuid, 'cashier', 'Cashier', false);
insert into public.role_permissions (role_id, permission_key)
  select id, 'shop.read' from public.roles where key = 'cashier' and shop_id = current_setting('test.shop_b')::uuid;
insert into public.audit_logs (scope_type, shop_id, actor_type, action, entity_type) values ('platform', null, 'system', 'test.platform', 'platform');

-- E. Generic cross-shop checks, for both backend roles, with shop A in the transaction ---------------------
create function pg_temp.check_shop_scope(p_role text, p_shop uuid, p_user uuid) returns void
language plpgsql as $$
declare r record; n bigint;
begin
  perform set_config('app.user_id', p_user::text, true);
  perform set_config('app.shop_id', p_shop::text, true);
  execute format('set local role %I', p_role);
  for r in select table_name from iso_registry where kind = 'tenant' loop
    continue when not has_table_privilege(p_role, r.table_name, 'SELECT');
    execute format('select count(*) from %s where shop_id is distinct from $1', r.table_name) into n using p_shop;
    if n <> 0 then raise exception '% sees % rows of another shop (or platform rows) in % with shop %', p_role, n, r.table_name, p_shop; end if;
  end loop;
  reset role;
end $$;

select pg_temp.check_shop_scope('app_api', current_setting('test.shop_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select pg_temp.check_shop_scope('app_api', current_setting('test.shop_b')::uuid, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select pg_temp.check_shop_scope('app_worker', current_setting('test.shop_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- F. Fail closed: no shop in the transaction means no tenant rows (own memberships excepted) --------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', '', true);
do $$
declare r record; n bigint;
begin
  for r in select table_name from iso_registry where kind = 'tenant' and table_name <> 'public.memberships' loop
    continue when not has_table_privilege('app_api', r.table_name, 'SELECT');
    execute format('select count(*) from %s', r.table_name) into n;
    if n <> 0 then raise exception 'app_api sees % rows of % without a shop', n, r.table_name; end if;
  end loop;
  if exists (select 1 from public.memberships where user_id <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') then raise exception 'memberships of others are visible'; end if;
end $$;
reset role;

-- G. Specific kinds ------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
begin
  -- user kind
  if (select count(*) from public.profiles) <> 1 then raise exception 'profiles: A must see only its own row'; end if;
  -- shop root
  if (select count(*) from public.shops) <> 1 or exists (select 1 from public.shops where id = current_setting('test.shop_b')::uuid) then raise exception 'shops: A must see only shop A'; end if;
  -- roles: system roles yes, the custom role of shop B no, and its permissions no
  if exists (select 1 from public.roles where shop_id = current_setting('test.shop_b')::uuid) then raise exception 'roles: custom role of shop B is visible to A'; end if;
  if exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id where r.shop_id = current_setting('test.shop_b')::uuid) then raise exception 'role_permissions of shop B visible'; end if;
  if (select count(*) from public.roles where shop_id is null) < 1 then raise exception 'system roles must stay visible'; end if;
  -- platform scope audit rows are never visible to a shop-scoped role
  if exists (select 1 from public.audit_logs where scope_type = 'platform' or shop_id is null) then raise exception 'platform audit row visible to a shop-scoped role'; end if;
end $$;
reset role;

-- H. Cross-shop WRITES are refused (no tenant switching by writing another shop's id) ---------------------------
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

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$insert into public.integration_accounts (shop_id, provider_type, provider_key) values (current_setting('test.shop_b')::uuid, 'channel', 'telegram')$q$, '42501');
select pg_temp.expect_error($q$insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_b')::uuid, 'user', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'test.cross', 'shop')$q$, '42501');
select pg_temp.expect_error($q$insert into private.integration_credentials (integration_account_id, shop_id, ciphertext, nonce, wrapped_key, wrap_nonce, key_id, key_version) values ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, decode(repeat('11', 21), 'hex'), decode(repeat('22', 12), 'hex'), decode(repeat('33', 48), 'hex'), decode(repeat('44', 12), 'hex'), 'main', 1)$q$, '42501');
-- updating shop B's rows changes nothing (RLS hides them): zero rows, no error
do $$
declare n bigint;
begin
  update public.integration_accounts set status = 'disabled' where id = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'A changed % rows of shop B', n; end if;
end $$;
reset role;
do $$
begin
  if (select status from public.integration_accounts where id = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1') <> 'pending' then raise exception 'shop B account was changed by shop A'; end if;
end $$;

-- I. Agent and platform scope (roles and tables that arrive in phase 8A and later) ---------------------------------
-- Conditional so the suite still runs on a database that was migrated only up to phase 8; from migration 6 on (phase 8A)
-- the role exists and these checks run, and every later phase runs them without change. The role must have NO privilege on ANY table of public or private.
do $$
declare t text; p text;
begin
  if exists (select 1 from pg_roles where rolname = 'app_platform_ai') then
    for t in select table_name from iso_registry loop
      foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
        if has_table_privilege('app_platform_ai', t, p) then raise exception 'app_platform_ai has % on %', p, t; end if;
      end loop;
    end loop;
    if (select rolbypassrls or rolsuper from pg_roles where rolname = 'app_platform_ai') then raise exception 'app_platform_ai bypasses row level security'; end if;
  end if;
  -- agent tables, once they exist, are tenant or platform tables and must therefore be in the registry (check A).
end $$;

do $$ begin raise notice 'ALL ISOLATION SUITE CHECKS PASSED'; end $$;
rollback;
