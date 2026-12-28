-- Phase 241, migration 92: prepaid extra units, used only after the month's plan limit is finished (docs/23). Forward-only.
-- Units are what the meter counts (voice_minute: SECONDS). They do not expire (Claude's assumption, owner to confirm).
create table public.usage_topups (
  shop_id uuid not null references public.shops (id) on delete cascade,
  meter_key text not null check (meter_key in ('ai_message', 'voice_minute', 'image_analysis', 'template_message', 'sms', 'assistant_run')),
  balance integer not null default 0 check (balance >= 0),
  primary key (shop_id, meter_key)
);
alter table public.usage_topups enable row level security;
revoke all on public.usage_topups from public, anon, authenticated, app_api, app_worker, app_platform_ai;
grant select on public.usage_topups to app_api, app_worker;
grant update (balance) on public.usage_topups to app_api, app_worker;
create policy usage_topups_read on public.usage_topups for select to app_api, app_worker using (shop_id = private.current_shop_id());
create policy usage_topups_spend on public.usage_topups for update to app_api, app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

alter table public.billing_admin_changes drop constraint billing_admin_changes_action_check;
alter table public.billing_admin_changes add constraint billing_admin_changes_action_check check (action in ('plan', 'subscription', 'override', 'price', 'topup'));

-- p_units is in the meter's own words: minutes for voice. A negative number takes a wrong grant back.
create function private.admin_add_topup(p_shop uuid, p_meter text, p_units integer, p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_add integer := case when p_meter = 'voice_minute' then p_units * 60 else p_units end;
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  if p_units = 0 or abs(p_units) > 1000000 then
    raise exception 'units must be between 1 and 1000000' using errcode = 'CD067';
  end if;
  if not exists (select 1 from public.shops where id = p_shop) then
    raise exception 'no such shop' using errcode = 'CD071';
  end if;
  insert into public.usage_topups (shop_id, meter_key) values (p_shop, p_meter) on conflict do nothing;
  update public.usage_topups set balance = balance + v_add where shop_id = p_shop and meter_key = p_meter and balance + v_add >= 0;
  if not found then
    raise exception 'the balance cannot go below zero' using errcode = 'CD067';
  end if;
  perform private.billing_admin_log('topup', p_shop::text, jsonb_build_object('meter', p_meter, 'units', p_units), p_reason);
end
$$;
revoke all on function private.admin_add_topup(uuid, text, integer, text) from public;
grant execute on function private.admin_add_topup(uuid, text, integer, text) to app_api;
