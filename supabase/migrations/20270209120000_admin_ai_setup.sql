-- Phase 267, migration 108: platform staff set AI models (with price) and routes. Forward-only. No key is stored here.
alter table public.ai_admin_changes drop constraint ai_admin_changes_action_check;
alter table public.ai_admin_changes add constraint ai_admin_changes_action_check check (action in ('switch', 'hold', 'budget', 'prompt', 'model', 'route'));

create function private.admin_ai_setup()
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'engineer', 'super_admin']);
  return jsonb_build_object(
    'models', coalesce((select jsonb_agg(jsonb_build_object('provider', m.provider_key, 'model', m.model, 'input_per_million_micro', m.input_per_million_micro,
        'output_per_million_micro', m.output_per_million_micro, 'audio_per_minute_micro', m.audio_per_minute_micro, 'currency', m.currency,
        'supports_structured', m.supports_structured, 'supports_vision', m.supports_vision, 'supports_audio', m.supports_audio, 'active', m.active)
        order by m.provider_key, m.model) from public.ai_models m), '[]'::jsonb),
    'routes', coalesce((select jsonb_agg(jsonb_build_object('name', r.name, 'primary_provider', r.primary_provider, 'primary_model', r.primary_model,
        'fallback_provider', r.fallback_provider, 'fallback_model', r.fallback_model, 'allowed_kinds', to_jsonb(r.allowed_kinds),
        'needs_vision', r.needs_vision, 'active', r.active) order by r.name) from public.ai_routes r), '[]'::jsonb));
end
$$;

create function private.admin_ai_save_model(p_provider text, p_model text, p_input bigint, p_output bigint, p_audio bigint, p_currency text, p_structured boolean, p_vision boolean, p_hears boolean, p_active boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  insert into public.ai_models (provider_key, model, input_per_million_micro, output_per_million_micro, audio_per_minute_micro, currency, supports_structured, supports_vision, supports_audio, active)
    values (p_provider, p_model, p_input, p_output, p_audio, p_currency, p_structured, p_vision, p_hears, p_active)
    on conflict (provider_key, model) do update set input_per_million_micro = excluded.input_per_million_micro, output_per_million_micro = excluded.output_per_million_micro,
      audio_per_minute_micro = excluded.audio_per_minute_micro, currency = excluded.currency, supports_structured = excluded.supports_structured,
      supports_vision = excluded.supports_vision, supports_audio = excluded.supports_audio, active = excluded.active, updated_at = now();
  perform private.ai_admin_log('model', left(p_provider || '/' || p_model, 80),
    jsonb_build_object('input', p_input, 'output', p_output, 'audio', p_audio, 'currency', p_currency, 'active', p_active), p_reason);
end
$$;

create function private.admin_ai_save_route(p_name text, p_provider text, p_model text, p_fallback_provider text, p_fallback_model text, p_kinds text[], p_vision boolean, p_active boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  if p_vision and exists (select 1 from public.ai_models m where not m.supports_vision
       and ((m.provider_key = p_provider and m.model = p_model) or (m.provider_key = p_fallback_provider and m.model = p_fallback_model))) then
    raise exception 'a route that needs pictures needs models that read pictures' using errcode = 'CD067';
  end if;
  insert into public.ai_routes (name, primary_provider, primary_model, fallback_provider, fallback_model, allowed_kinds, needs_vision, active)
    values (p_name, p_provider, p_model, p_fallback_provider, p_fallback_model, p_kinds, p_vision, p_active)
    on conflict (name) do update set primary_provider = excluded.primary_provider, primary_model = excluded.primary_model,
      fallback_provider = excluded.fallback_provider, fallback_model = excluded.fallback_model, allowed_kinds = excluded.allowed_kinds,
      needs_vision = excluded.needs_vision, active = excluded.active, updated_at = now();
  perform private.ai_admin_log('route', p_name,
    jsonb_build_object('primary', p_provider || '/' || p_model, 'fallback', p_fallback_provider || '/' || p_fallback_model, 'kinds', to_jsonb(p_kinds), 'active', p_active), p_reason);
end
$$;

revoke all on function private.admin_ai_setup(), private.admin_ai_save_model(text, text, bigint, bigint, bigint, text, boolean, boolean, boolean, boolean, text), private.admin_ai_save_route(text, text, text, text, text, text[], boolean, boolean, text) from public;
grant execute on function private.admin_ai_setup(), private.admin_ai_save_model(text, text, bigint, bigint, bigint, text, boolean, boolean, boolean, boolean, text), private.admin_ai_save_route(text, text, text, text, text, text[], boolean, boolean, text) to app_api;
