-- Migration 106 (CI fix after phase 265), forward-only. Migration 103 failed when the same code was given twice:
-- clock_timestamp() differs per row, so "distinct" over (code, time) removed nothing.
create or replace function private.mark_health_alerts_sent(p_codes text[])
returns void language plpgsql security definer
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'health alerts are marked by the system only' using errcode = 'CD060';
  end if;
  insert into private.health_alert_sends (code, sent_at)
    select d.code, clock_timestamp() from (select distinct unnest(p_codes) as code) d
    on conflict (code) do update set sent_at = excluded.sent_at;
end
$$;
