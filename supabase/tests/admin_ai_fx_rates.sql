-- Phase 271: migration 110. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2710000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super271@example.test') on conflict do nothing;
insert into public.ai_models (provider_key, model, input_per_million_micro, output_per_million_micro, currency)
  values ('openai', 'fx-test-271', 150000, 600000, 'USD');
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2710000-0000-4000-8000-000000000001', 'super_admin', true, 'active');
set local role app_api;
select set_config('app.user_id', 'f2710000-0000-4000-8000-000000000001', true);
do $$ begin
  perform private.admin_ai_set_fx_rate('PKR', 280000000, 'start');
  begin
    perform private.admin_ai_set_fx_rate('USD', 1000000, 'x');
    raise exception 'USD has no rate';
  exception when sqlstate 'CD067' then null;
  end;
end $$;
reset role;
set local role app_worker;
do $$ declare p jsonb := private.ai_get_price('openai', 'fx-test-271', 'PKR'); begin
  if p ->> 'currency' <> 'PKR' or (p ->> 'input_per_million_micro')::bigint <> 42000000 then raise exception 'not converted: %', p; end if;
  if private.ai_get_price('openai', 'fx-test-271', 'AED') ->> 'currency' <> 'USD' then raise exception 'no rate must stay USD'; end if;
end $$;
rollback;
