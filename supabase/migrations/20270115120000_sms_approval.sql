-- Phase 217, migration 83: our approval of a shop's order SMS. Forward-only. NOT run yet.
-- The approval is for the shop NAME we saw: a rename stops the SMS until it is approved again.
alter table public.sms_settings add column approved_name text, add column approved_by uuid references auth.users (id) on delete set null;

create or replace function private.sms_order_context(p_order uuid)
returns table (enabled boolean, language text, approved_at timestamptz, consented boolean, phone text, shop_name text, order_ref text)
language sql stable security definer
set search_path = ''
as $$
  select s.enabled, s.language, case when s.approved_name = h.name then s.approved_at end,
    coalesce((select r.granted and r.channel = 'sms' from public.consent_records r
      where r.shop_id = o.shop_id and r.subject_type = 'customer' and r.customer_id = o.customer_id
        and r.purpose = 'messaging_opt_in' and (r.channel = 'sms' or r.channel is null)
      order by r.id desc limit 1), false),
    c.phone_e164, h.name, o.order_number::text
  from public.orders o
  join public.shops h on h.id = o.shop_id and h.status = 'active'
  join public.customers c on c.shop_id = o.shop_id and c.id = o.customer_id
  join public.sms_settings s on s.shop_id = o.shop_id
  where o.shop_id = private.current_shop_id() and o.id = p_order
$$;

create function private.admin_list_sms_requests()
returns table (shop_id uuid, shop_name text, language text, approved boolean)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'super_admin']);
  return query select s.shop_id, h.name, s.language, coalesce(s.approved_at is not null and s.approved_name = h.name, false)
    from public.sms_settings s join public.shops h on h.id = s.shop_id
    where s.enabled and h.status = 'active' order by 4, 2 limit 500;
end
$$;

-- p_name is the name the person saw: if the shop renamed meanwhile, nothing is approved.
create function private.admin_set_sms_approval(p_shop uuid, p_name text, p_approved boolean)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'super_admin']);
  update public.sms_settings s set
      approved_at = case when p_approved then now() end,
      approved_name = case when p_approved then p_name end,
      approved_by = private.current_user_id()
    from public.shops h where h.id = s.shop_id and s.shop_id = p_shop and h.name = p_name;
  return found;
end
$$;
revoke all on function private.admin_list_sms_requests() from public;
revoke all on function private.admin_set_sms_approval(uuid, text, boolean) from public;
grant execute on function private.admin_list_sms_requests() to app_api;
grant execute on function private.admin_set_sms_approval(uuid, text, boolean) to app_api;
