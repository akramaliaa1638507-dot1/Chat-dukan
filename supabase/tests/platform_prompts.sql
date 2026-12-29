-- Phase 266: migration 107. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2660000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super266@example.test'),
  ('f2660000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'nobody266@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2660000-0000-4000-8000-000000000001', 'super_admin', true, 'active');

set local role app_api;
select set_config('app.user_id', 'f2660000-0000-4000-8000-000000000001', true);
do $$ declare v_id uuid; begin
  v_id := private.admin_prompt_create('phase266_task', 'customer_chat', 'Answer politely.', 'customer_reply', 'first text');
  perform set_config('test.prompt_id', v_id::text, true);
  if private.admin_prompt_change(v_id, 'submit', null, 'send to check') <> 'evaluating' then raise exception 'submit failed'; end if;
  begin
    perform private.admin_prompt_change(v_id, 'approve', null, 'too early');
    raise exception 'approval without a run must be refused';
  exception when sqlstate 'CD035' then null;
  end;
end $$;

reset role;
set local role app_worker;
select set_config('app.actor_type', 'system', true);
select set_config('app.user_id', '', true);
do $$ declare v_run uuid; v_next jsonb; begin
  v_next := private.worker_prompt_eval_next();
  if v_next->>'id' is distinct from current_setting('test.prompt_id') then raise exception 'the waiting version was not found: %', v_next; end if;
  v_run := private.worker_prompt_eval_start(current_setting('test.prompt_id')::uuid, 'phase266_set', repeat('a', 64), 900);
  if private.worker_prompt_eval_next() is not null then raise exception 'a version with a run must not be picked again'; end if;
  perform private.worker_prompt_eval_finish(v_run, 'passed', 10, 10, 1000, null);
end $$;

reset role;
set local role app_api;
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'f2660000-0000-4000-8000-000000000001', true);
do $$ declare v_id uuid := current_setting('test.prompt_id')::uuid; begin
  if private.admin_prompt_change(v_id, 'approve', null, 'checked') <> 'approved' then raise exception 'approve failed'; end if;
  if private.admin_prompt_change(v_id, 'activate', null, 'go live') <> 'active' then raise exception 'activate failed'; end if;
  if jsonb_array_length(private.admin_prompt_get(v_id)->'runs') <> 1 then raise exception 'one run expected'; end if;
end $$;
select set_config('app.user_id', 'f2660000-0000-4000-8000-000000000003', true);
do $$ begin
  begin
    perform private.admin_prompt_create('phase266_task', 'customer_chat', 'x', 'customer_reply', 'no right');
    raise exception 'a non admin must be refused';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
rollback;
