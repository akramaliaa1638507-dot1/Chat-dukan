-- Phase 252: migration 100. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2520000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super252@example.test'),
  ('f2520000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'owner252@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2520000-0000-4000-8000-000000000001', 'super_admin', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2520000-0000-4000-8000-000000000002', 'Help Shop', 'support-252', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.profiles (user_id) values ('f2520000-0000-4000-8000-000000000003') on conflict do nothing;
insert into public.memberships (shop_id, user_id, role_id, status)
  select 'f2520000-0000-4000-8000-000000000002', 'f2520000-0000-4000-8000-000000000003', r.id, 'active' from public.roles r where r.key = 'owner' and r.shop_id is null;
set local role app_api;
select set_config('app.shop_id', 'f2520000-0000-4000-8000-000000000002', true);

select set_config('app.user_id', 'f2520000-0000-4000-8000-000000000001', true);
do $$ begin
  begin
    perform private.admin_support_view('f2520000-0000-4000-8000-000000000002', 'test');
    raise exception 'no view without a grant';
  exception when sqlstate 'CD077' then null;
  end;
  begin
    perform private.support_access_set('f2520000-0000-4000-8000-000000000002', 24);
    raise exception 'staff must not grant themselves access';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('app.user_id', 'f2520000-0000-4000-8000-000000000003', true);
select private.support_access_set('f2520000-0000-4000-8000-000000000002', 1);
select set_config('app.user_id', 'f2520000-0000-4000-8000-000000000001', true);
select private.admin_support_view('f2520000-0000-4000-8000-000000000002', 'test');
select set_config('app.user_id', 'f2520000-0000-4000-8000-000000000003', true);
do $$
declare v_shop constant uuid := 'f2520000-0000-4000-8000-000000000002';
begin
  if not (private.support_access_state(v_shop) -> 'log' @> '[{"action": "view", "reason": "test"}]') then raise exception 'owner must see the view'; end if;
  perform private.support_access_set(v_shop, 0);
  if private.support_access_state(v_shop) ->> 'active_until' is not null then raise exception 'revoke failed'; end if;
end $$;
rollback;
