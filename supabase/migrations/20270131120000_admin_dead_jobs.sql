-- Phase 251, migration 99: platform staff see dead jobs and retry one. Forward-only. Never a payload.
-- Read: support, engineer, super_admin. Retry: engineer, super_admin. Every retry is logged with a reason.
create table public.dead_letter_retries (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('outbox', 'webhook')),
  event_id uuid not null,
  target_shop_id uuid not null references public.shops (id) on delete cascade,
  kind text not null,
  reason text not null check (char_length(reason) between 1 and 300),
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.dead_letter_retries enable row level security;
revoke all on public.dead_letter_retries from public, anon, authenticated, app_api, app_worker, app_platform_ai;

create function private.admin_dead_jobs()
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('source', d.source, 'id', d.id, 'shop_id', d.shop_id, 'shop_name', s.name, 'shop_status', s.status,
      'kind', d.kind, 'attempts', d.attempts, 'last_error', d.last_error, 'created_at', d.created_at) order by d.created_at desc)
    from private.list_dead_letters(50) d join public.shops s on s.id = d.shop_id), '[]'::jsonb);
end
$$;

create function private.admin_retry_dead_job(p_source text, p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_shop uuid; v_kind text; v_status text;
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 300 then
    raise exception 'a reason of 1 to 300 characters is needed' using errcode = 'CD067';
  end if;
  if p_source = 'outbox' then
    select o.shop_id, o.event_type into v_shop, v_kind from private.outbox_events o where o.id = p_id and o.status = 'dead';
  elsif p_source = 'webhook' then
    select w.shop_id, w.provider_key || ':' || w.event_type into v_shop, v_kind from private.webhook_events w where w.id = p_id and w.status = 'dead';
  end if;
  if v_shop is null then raise exception 'no such dead job' using errcode = 'CD071'; end if;
  -- The worker drops jobs of a stopped shop and marks them done, so a retry would destroy the job.
  select s.status into v_status from public.shops s where s.id = v_shop for share;
  if v_status in ('suspended', 'closed') then raise exception 'the shop is not running' using errcode = 'CD075'; end if;
  if not private.replay_dead_letter(p_source, p_id) then raise exception 'this job cannot be retried' using errcode = 'CD076'; end if;
  insert into public.dead_letter_retries (source, event_id, target_shop_id, kind, reason, changed_by)
    values (p_source, p_id, v_shop, v_kind, btrim(p_reason), private.current_user_id());
end
$$;

revoke all on function private.admin_dead_jobs(), private.admin_retry_dead_job(text, uuid, text) from public;
grant execute on function private.admin_dead_jobs(), private.admin_retry_dead_job(text, uuid, text) to app_api;
