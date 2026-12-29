-- Phase 255, migration 103: the worker emails staff about health alerts. Forward-only. Counts and ages only.
create table private.health_alert_sends (
  code text primary key check (code ~ '^[a-z][a-z_]{1,39}$'),
  sent_at timestamptz not null default clock_timestamp()
);
alter table private.health_alert_sends enable row level security;
revoke all on private.health_alert_sends from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The figures of migration 102, now in one place for the admin screen and the worker.
create function private.health_measures()
returns jsonb language sql security definer stable
set search_path = ''
as $$
  select jsonb_build_object(
    'dead_jobs', (select count(*) from private.outbox_events o where o.status = 'dead')
               + (select count(*) from private.webhook_events w where w.status = 'dead' and w.shop_id is not null),
    'job_wait_seconds', (select coalesce(greatest(0, floor(extract(epoch from now() - min(o.available_at)))), 0)::bigint
                         from private.outbox_events o where o.status in ('pending', 'failed')),
    'webhook_wait_seconds', (select coalesce(greatest(0, floor(extract(epoch from now() - min(w.next_attempt_at)))), 0)::bigint
                             from private.webhook_events w where w.shop_id is not null and w.status in ('accepted', 'failed')),
    'ai_runs', (select count(*) from public.ai_agent_runs r where r.started_at > now() - interval '1 hour' and r.status <> 'running'),
    'ai_failed', (select count(*) from public.ai_agent_runs r where r.started_at > now() - interval '1 hour' and r.status = 'failed')
  )
$$;

create or replace function private.admin_health()
returns jsonb language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  return private.health_measures();
end
$$;

create function private.worker_health()
returns jsonb language plpgsql security definer stable
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'health figures are read by the system only' using errcode = 'CD060';
  end if;
  return private.health_measures();
end
$$;

-- The codes with no email in the last 3 hours.
create function private.health_alerts_due(p_codes text[])
returns text[] language plpgsql security definer stable
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'health alerts are read by the system only' using errcode = 'CD060';
  end if;
  return coalesce((select array_agg(c.code order by c.n) from unnest(p_codes) with ordinality as c(code, n)
    where not exists (select 1 from private.health_alert_sends s where s.code = c.code and s.sent_at > now() - interval '3 hours')), array[]::text[]);
end
$$;

create function private.mark_health_alerts_sent(p_codes text[])
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'health alerts are marked by the system only' using errcode = 'CD060';
  end if;
  insert into private.health_alert_sends (code, sent_at) select distinct c, clock_timestamp() from unnest(p_codes) as c
    on conflict (code) do update set sent_at = excluded.sent_at;
end
$$;

revoke all on function private.health_measures(), private.worker_health(), private.health_alerts_due(text[]), private.mark_health_alerts_sent(text[]) from public;
grant execute on function private.worker_health(), private.health_alerts_due(text[]), private.mark_health_alerts_sent(text[]) to app_worker;
