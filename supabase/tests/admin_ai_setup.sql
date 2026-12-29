-- Phase 267: migration 108. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2670000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super267@example.test'),
  ('f2670000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'nobody267@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2670000-0000-4000-8000-000000000001', 'super_admin', true, 'active');
set local role app_api;
select set_config('app.user_id', 'f2670000-0000-4000-8000-000000000001', true);
do $$ declare v jsonb; begin
  perform private.admin_ai_save_model('openai', 'phase267-model', 100, 200, null, 'USD', true, false, false, true, 'add');
  perform private.admin_ai_save_model('openai', 'phase267-model', 150, 200, null, 'USD', true, false, false, true, 'new price');
  perform private.admin_ai_save_route('phase267_route', 'openai', 'phase267-model', null, null, array['customer_chat', 'company_assistant'], false, true, 'add');
  v := private.admin_ai_setup();
  if not exists (select 1 from jsonb_array_elements(v->'models') x where x->>'model' = 'phase267-model' and (x->>'input_per_million_micro')::int = 150) then
    raise exception 'the model price was not saved: %', v; end if;
  if not exists (select 1 from jsonb_array_elements(v->'routes') x where x->>'name' = 'phase267_route') then raise exception 'the route was not saved'; end if;
  begin
    perform private.admin_ai_save_route('phase267_bad', 'openai', 'no-such-model', null, null, array['customer_chat'], false, true, 'bad');
    raise exception 'an unknown model must be refused';
  exception when foreign_key_violation then null;
  end;
  begin
    perform private.admin_ai_save_route('phase267_bad', 'openai', 'phase267-model', null, null, array['customer_chat'], true, true, 'bad');
    raise exception 'a picture route needs a picture model';
  exception when sqlstate 'CD067' then null;
  end;
end $$;
select set_config('app.user_id', 'f2670000-0000-4000-8000-000000000003', true);
do $$ begin
  begin
    perform private.admin_ai_setup();
    raise exception 'a non admin must be refused';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
rollback;
