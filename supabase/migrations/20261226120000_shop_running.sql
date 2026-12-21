-- Phase 163 (migration 63): A CLOSED OR SUSPENDED SHOP STOPS (docs/13 D3). Forward-only. Written without a database: NOT run yet.
-- One small question for the worker: may the jobs of this shop run? Only a shop in status `onboarding` or `active` runs. An unknown shop, a `suspended` shop
-- and a `closed` shop do not. The job runtime (backend/src/jobs/runtime.ts) asks before it runs an outbox event (the AI, outgoing WhatsApp, every shop job)
-- or a webhook event (incoming WhatsApp), and drops the event of a shop that does not run. It reads one column and nothing else.
-- SQLSTATE: CD157 only the system may ask.

create function private.shop_is_running(p_shop uuid)
returns boolean
language plpgsql security definer stable
set search_path = ''
as $$
declare
  v_status text;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'only the system asks if a shop runs' using errcode = 'CD157';
  end if;
  select s.status into v_status from public.shops s where s.id = p_shop;
  return coalesce(v_status in ('onboarding', 'active'), false);
end
$$;
revoke all on function private.shop_is_running(uuid) from public;
grant execute on function private.shop_is_running(uuid) to app_worker;
