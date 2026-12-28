-- Phase 216, migration 82: what the job needs for one order SMS. Forward-only. NOT run yet.
-- A definer function, so app_worker gets no new table grant (it cannot read consent_records). It answers only for the
-- shop of the transaction.
create function private.sms_order_context(p_order uuid)
returns table (enabled boolean, language text, approved_at timestamptz, consented boolean, phone text, shop_name text, order_ref text)
language sql stable security definer
set search_path = ''
as $$
  select s.enabled, s.language, s.approved_at,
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
revoke all on function private.sms_order_context(uuid) from public;
grant execute on function private.sms_order_context(uuid) to app_worker;
