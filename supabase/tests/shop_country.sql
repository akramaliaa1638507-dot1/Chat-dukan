-- Phase 259: migration 105. One transaction, rolled back.
begin;
select set_config('app.actor_type', 'user', true);
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2590000-0000-4000-8000-000000000002', 'Flag Shop', 'flag-259', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
set local role app_worker;
do $$ begin
  if private.shop_country('f2590000-0000-4000-8000-000000000002') is distinct from 'PK' then raise exception 'country expected'; end if;
  if private.shop_country('f2590000-0000-4000-8000-000000000009') is not null then raise exception 'unknown shop has no country'; end if;
end $$;
rollback;
