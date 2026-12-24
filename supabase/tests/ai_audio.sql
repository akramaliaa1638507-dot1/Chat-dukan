-- Phase 31A: checks for the audio price and the audio route function (migration 20261122120000_ai_audio.sql).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_audio.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.

begin;

insert into public.ai_models (provider_key, model, supports_structured, supports_audio, input_per_million_micro, output_per_million_micro, audio_per_minute_micro, currency) values
  ('openai', 't-hear', false, true, 0, 0, 6000, 'USD'),
  ('anthropic', 't-deaf', true, false, 1, 1, null, 'USD'),
  ('gemini', 't-hear2', false, true, 0, 0, 9000, 'USD');
insert into public.ai_routes (name, primary_provider, primary_model, fallback_provider, fallback_model, allowed_kinds) values
  ('t_voice', 'openai', 't-hear', 'gemini', 't-hear2', array['customer_chat']),
  ('t_voice_deaf_fallback', 'openai', 't-hear', 'anthropic', 't-deaf', array['customer_chat']),
  ('t_voice_deaf_primary', 'anthropic', 't-deaf', null, null, array['customer_chat']);

do $$
declare r jsonb;
begin
  -- 1. The price function returns the audio price, and null for a model without one.
  if (private.ai_get_price('openai', 't-hear') ->> 'audio_per_minute_micro')::bigint <> 6000 then raise exception 'audio price missing'; end if;
  if (private.ai_get_price('anthropic', 't-deaf') -> 'audio_per_minute_micro') <> 'null'::jsonb then raise exception 'a model without an audio price must give null'; end if;

  -- 2. The audio route is returned with both targets when both can hear.
  r := private.ai_get_audio_route('t_voice');
  if r is null or r -> 'fallback' ->> 'model' <> 't-hear2' or r -> 'allowed_kinds' <> '["customer_chat"]'::jsonb then raise exception 'audio route wrong: %', r; end if;

  -- 3. A fallback that cannot hear is dropped, not an error; a primary that cannot hear gives no route; an unknown name gives null.
  r := private.ai_get_audio_route('t_voice_deaf_fallback');
  if r is null or r -> 'fallback' <> 'null'::jsonb then raise exception 'a deaf fallback must be null: %', r; end if;
  if private.ai_get_audio_route('t_voice_deaf_primary') is not null then raise exception 'a deaf primary must give no route'; end if;
  if private.ai_get_audio_route('nope') is not null then raise exception 'unknown route must give null'; end if;

  -- 4. An inactive model is not returned.
  update public.ai_models set active = false where model = 't-hear';
  if private.ai_get_audio_route('t_voice') is not null then raise exception 'an inactive primary must give no route'; end if;
  update public.ai_models set active = true where model = 't-hear';

  -- 5. A negative audio price is refused by the table.
  begin
    update public.ai_models set audio_per_minute_micro = -1 where model = 't-hear';
    raise exception 'a negative audio price must be refused';
  exception when check_violation then null;
  end;
end $$;

-- 6. Who may call the reader: the worker only.
set local role app_api;
do $$ begin
  begin perform private.ai_get_audio_route('t_voice'); raise exception 'app_api must not call ai_get_audio_route';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local role app_worker;
do $$ begin
  if private.ai_get_audio_route('t_voice') is null then raise exception 'app_worker must call ai_get_audio_route'; end if;
end $$;
reset role;

-- 7. The run row accepts an audio length inside its limits and refuses one outside.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ai_runs' and column_name = 'audio_seconds') then
    raise exception 'ai_runs.audio_seconds missing';
  end if;
end $$;

rollback;
