-- Phase 163: checks for migration 20261226120000_shop_running.sql.
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/shop_running.sql
-- One transaction, rolled back. Written without a database: NOT run yet.
begin;

insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('63000000-0000-4000-8000-000000000001', 'S onboarding', 'run-onboarding', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'onboarding'),
  ('63000000-0000-4000-8000-000000000002', 'S active', 'run-active', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('63000000-0000-4000-8000-000000000003', 'S suspended', 'run-suspended', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'suspended'),
  ('63000000-0000-4000-8000-000000000004', 'S closed', 'run-closed', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'closed');

select set_config('app.actor_type', 'user', true);
do $$
begin
  perform private.shop_is_running('63000000-0000-4000-8000-000000000002');
  raise exception 'a non-system actor must be refused';
exception when others then
  if sqlstate <> 'CD157' then raise exception 'expected CD157 but got % (%)', sqlstate, sqlerrm; end if;
end $$;

select set_config('app.actor_type', 'system', true);
do $$
begin
  if private.shop_is_running('63000000-0000-4000-8000-000000000001') is distinct from true then raise exception 'onboarding must run'; end if;
  if private.shop_is_running('63000000-0000-4000-8000-000000000002') is distinct from true then raise exception 'active must run'; end if;
  if private.shop_is_running('63000000-0000-4000-8000-000000000003') is distinct from false then raise exception 'suspended must not run'; end if;
  if private.shop_is_running('63000000-0000-4000-8000-000000000004') is distinct from false then raise exception 'closed must not run'; end if;
  if private.shop_is_running(gen_random_uuid()) is distinct from false then raise exception 'unknown shop must not run'; end if;
  if private.shop_is_running(null) is distinct from false then raise exception 'null must not run'; end if;
end $$;

rollback;
