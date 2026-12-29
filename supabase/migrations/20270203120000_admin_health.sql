-- Phase 254, migration 102: platform staff read health figures. Forward-only. Read only: counts and ages, never a payload or a shop.
create function private.admin_health()
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  return jsonb_build_object(
    'dead_jobs', (select count(*) from private.outbox_events o where o.status = 'dead')
               + (select count(*) from private.webhook_events w where w.status = 'dead' and w.shop_id is not null),
    'job_wait_seconds', (select coalesce(greatest(0, floor(extract(epoch from now() - min(o.available_at)))), 0)::bigint
                         from private.outbox_events o where o.status in ('pending', 'failed')),
    'webhook_wait_seconds', (select coalesce(greatest(0, floor(extract(epoch from now() - min(w.next_attempt_at)))), 0)::bigint
                             from private.webhook_events w where w.shop_id is not null and w.status in ('accepted', 'failed')),
    'ai_runs', (select count(*) from public.ai_agent_runs r where r.started_at > now() - interval '1 hour' and r.status <> 'running'),
    'ai_failed', (select count(*) from public.ai_agent_runs r where r.started_at > now() - interval '1 hour' and r.status = 'failed')
  );
end
$$;
revoke all on function private.admin_health() from public;
grant execute on function private.admin_health() to app_api;
