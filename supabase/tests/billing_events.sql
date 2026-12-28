-- Phase 233: checks for migration 20270120120000_billing_provider_events.sql. One transaction, rolled back. NOT run yet.
begin;
insert into public.plans (code, name) values ('paid_test', 'Paid') on conflict do nothing;
insert into public.billing_plan_prices (provider, price_ref, plan_code) values ('fake', 'price_1', 'paid_test');
set local role app_worker;
do $$
declare
  v_shop uuid := gen_random_uuid();
begin
  if private.apply_billing_event('fake', 'e1', now(), v_shop, 's1', 'price_1', 'active', now(), now() + interval '30 days', null) <> 'unknown_shop' then
    raise exception 'an unknown shop must be refused';
  end if;
  begin
    insert into public.billing_events (provider, event_ref, target_shop, outcome, occurred_at) values ('fake', 'x', v_shop, 'applied', now());
    raise exception 'the event table must be closed';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
