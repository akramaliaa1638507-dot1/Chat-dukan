-- Phase 242: checks for migration 20270125120000_topup_packs.sql. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('eeeeeeee-eeee-4eee-8eee-000000000001', 'authenticated', 'authenticated', 'fin242@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('eeeeeeee-eeee-4eee-8eee-000000000001', 'finance', true, 'active');
set local role app_api;
select set_config('app.user_id', 'eeeeeeee-eeee-4eee-8eee-000000000001', true);
select private.admin_save_topup_pack('sms_test', 'sms', 100, 500, true, 'test');
do $$ begin
  if not exists (select 1 from private.active_topup_packs() where code = 'sms_test' and units = 100) then raise exception 'the pack should be offered'; end if;
  perform * from private.admin_list_payment_claims();
  begin
    perform private.submit_topup_claim(gen_random_uuid(), 'sms_test', 'bank', 'TEST-242', 500);
    raise exception 'another shop must be refused';
  exception when sqlstate 'CD070' then null;
  end;
  begin
    perform 1 from public.topup_packs;
    raise exception 'the pack table must be closed';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
