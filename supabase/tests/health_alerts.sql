-- Phase 255: migration 103. One transaction, rolled back.
begin;
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$ declare due text[]; begin
  if private.worker_health()->>'dead_jobs' is null then raise exception 'figures expected'; end if;
  perform private.mark_health_alerts_sent(array['dead_jobs', 'dead_jobs']);
  due := private.health_alerts_due(array['dead_jobs', 'job_wait']);
  if due <> array['job_wait'] then raise exception 'only job_wait is due, got %', due; end if;
end $$;
select set_config('app.actor_type', 'user', true);
do $$ begin
  begin
    perform private.worker_health();
    raise exception 'a person actor must be refused';
  exception when sqlstate 'CD060' then null;
  end;
end $$;
reset role;
update private.health_alert_sends set sent_at = now() - interval '4 hours' where code = 'dead_jobs';
set local role app_worker;
select set_config('app.actor_type', 'system', true);
do $$ begin
  if private.health_alerts_due(array['dead_jobs']) <> array['dead_jobs'] then raise exception 'due again after 3 hours'; end if;
end $$;
rollback;
