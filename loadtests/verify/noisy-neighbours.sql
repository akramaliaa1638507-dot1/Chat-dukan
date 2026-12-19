-- Phase 150: checks AFTER loadtests/noisy-neighbours.js. Run as the database owner, against the STAGING database:
--   psql "<staging connection string>" -v run=<RUN_ID of the run> -f loadtests/verify/noisy-neighbours.sql
-- Written without a database: NOT run yet. Wait until the worker has drained the queue first.
-- Pass when: failed_or_dead = 0 for both kinds, and the quiet row's p95_seconds is close to the quiet-only baseline run (NOISY_SHOPS=0). The first real run sets
-- the baseline; the target "close" (for example within 2 times) is a guess to be revised after real measurements (docs/03).

select case when payload::text like '%wamid.LT' || :'run' || '-noisy-%' then 'noisy' else 'quiet' end as kind,
       count(distinct shop_id) as shops,
       count(*) as events,
       count(*) filter (where status = 'processed') as processed,
       count(*) filter (where status in ('accepted', 'processing')) as waiting,
       count(*) filter (where status in ('failed', 'dead')) as failed_or_dead,
       round(percentile_cont(0.5) within group (order by extract(epoch from processed_at - received_at)) filter (where status = 'processed')::numeric, 2) as p50_seconds,
       round(percentile_cont(0.95) within group (order by extract(epoch from processed_at - received_at)) filter (where status = 'processed')::numeric, 2) as p95_seconds,
       round(max(extract(epoch from processed_at - received_at)) filter (where status = 'processed')::numeric, 2) as max_seconds
from private.webhook_events
where provider_key = 'whatsapp' and payload::text like '%wamid.LT' || :'run' || '-%'
group by 1
order by 1;
