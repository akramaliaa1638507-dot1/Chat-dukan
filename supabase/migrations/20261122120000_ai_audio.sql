-- Phase 31A: the AI gateway gets an audio call (speech to text). Forward-only. Written without a database: NOT run against a real database yet.
--   ai_models.audio_per_minute_micro  price of ONE minute of audio in micro-units of the currency (integer money, no float). Null means the
--                                     model has no audio price, and the gateway then refuses an audio call to it before any money is spent.
--   ai_runs.audio_seconds             the audio length the cost was computed from (an ESTIMATE from the file size, see the gateway). 0 for text calls.
--   private.ai_get_price              now also returns that price (null when there is none).
--   private.ai_get_audio_route        a route for audio: active, its primary model can hear (supports_audio) and is active with an enabled provider.
--                                     A fallback that cannot hear is returned as null instead of failing the route. Audio models need not
--                                     support structured output, which is why the text function `ai_get_route` cannot be used for them.
-- Codes and numbers only: no audio, no transcript, no provider text in any run row (docs/01 section 12).

alter table public.ai_models
  add column audio_per_minute_micro bigint check (audio_per_minute_micro is null or audio_per_minute_micro >= 0);

alter table public.ai_runs
  add column audio_seconds int not null default 0 check (audio_seconds >= 0 and audio_seconds <= 86400);

create or replace function private.ai_get_price(p_provider text, p_model text) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'input_per_million_micro', m.input_per_million_micro,
    'output_per_million_micro', m.output_per_million_micro,
    'audio_per_minute_micro', m.audio_per_minute_micro,
    'currency', m.currency
  )
  from public.ai_models m join public.ai_providers p on p.key = m.provider_key
  where m.provider_key = p_provider and m.model = p_model and m.active and p.enabled;
$$;

create function private.ai_get_audio_route(p_name text) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'primary', jsonb_build_object('provider', r.primary_provider, 'model', r.primary_model),
    'fallback', (
      select jsonb_build_object('provider', r.fallback_provider, 'model', r.fallback_model)
      from public.ai_models fm join public.ai_providers fp on fp.key = fm.provider_key
      where r.fallback_provider is not null and fm.provider_key = r.fallback_provider and fm.model = r.fallback_model
        and fm.active and fp.enabled and fm.supports_audio
    ),
    'allowed_kinds', to_jsonb(r.allowed_kinds)
  )
  from public.ai_routes r
  join public.ai_models pm on pm.provider_key = r.primary_provider and pm.model = r.primary_model
  join public.ai_providers pp on pp.key = pm.provider_key
  where r.name = p_name and r.active and pm.active and pp.enabled and pm.supports_audio;
$$;

revoke all on function private.ai_get_audio_route(text) from public;
grant execute on function private.ai_get_audio_route(text) to app_worker;
