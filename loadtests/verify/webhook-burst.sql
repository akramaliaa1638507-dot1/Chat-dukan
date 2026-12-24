-- Phase 150: checks AFTER loadtests/webhook-burst.js. Run as the database owner (the table is in the private schema), against the STAGING database:
--   psql "<staging connection string>" -v run=<RUN_ID of the run> -f loadtests/verify/webhook-burst.sql
-- Written without a database: NOT run yet.
-- Wait until the worker has drained the queue (the "waiting" number is 0) before you read the result.
-- Pass when: events_stored = unique events k6 printed at the end (nothing lost, duplicates stored once), failed_or_dead = 0, waiting = 0 after the drain,
-- and messages_stored = events_stored (one message per event; every event holds exactly one message).

select count(*) as events_stored,
       count(*) filter (where status = 'processed') as processed,
       count(*) filter (where status in ('accepted', 'processing')) as waiting,
       count(*) filter (where status in ('failed', 'dead')) as failed_or_dead,
       count(*) filter (where not signature_verified) as unsigned_stored
from private.webhook_events
where provider_key = 'whatsapp' and payload::text like '%wamid.LT' || :'run' || '-burst-%';

select count(*) as messages_stored
from public.messages
where external_message_id like 'wamid.LT' || :'run' || '-burst-%';

-- How long an event waited from arrival to processed (seconds).
select round(percentile_cont(0.5) within group (order by extract(epoch from processed_at - received_at))::numeric, 2) as p50_seconds,
       round(percentile_cont(0.95) within group (order by extract(epoch from processed_at - received_at))::numeric, 2) as p95_seconds,
       round(max(extract(epoch from processed_at - received_at))::numeric, 2) as max_seconds
from private.webhook_events
where provider_key = 'whatsapp' and status = 'processed' and payload::text like '%wamid.LT' || :'run' || '-burst-%';
