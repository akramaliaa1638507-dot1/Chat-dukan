# 2. Stuck queue

Status: written from docs/03 section 31 and `supabase/migrations/20261112120000_job_queue.sql`, not tried.

## Signs
Customer replies are late; the log line `queue_stats` shows an old oldest-waiting age (alert level in the docs: above 300 seconds for customer replies); `private.webhook_events` has many `accepted` rows that do not change.

## First 5 minutes
1. Is the worker running at all? Look at the worker service in the hosting dashboard and its log.
2. Do not delete jobs. Do not restart the worker twice in a row without reading its log.

## Diagnose
1. `select * from private.queue_stats();` gives source, status, count and oldest age in seconds.
2. A row that stays `processing` after its lease runs out is taken again by itself, so wait one lease before treating it as stuck.
3. Worker log: permission errors on first start mean the `app_worker` role or the `pgboss` schema grant is missing; connection errors mean `WORKER_DATABASE_URL` must be the DIRECT connection (port 5432), not the pooler.
4. One shop flooding the queue: group waiting rows by shop. The worker is fair per shop (3 rows in flight per shop); a flooding shop slows only itself.
5. A slow AI provider makes AI jobs wait: see runbook 6.

## Fix
Restart the worker (it drains in-flight jobs). Fix the cause found above. If one shop floods, see runbook 8 or set its AI switch. If the queue is simply too long, give the worker more room (`WORKER_DISPATCH_INTERVAL_MS` and concurrency are settings; the capacity numbers are assumptions, not measured).

## Verify
`private.queue_stats()` shows the oldest waiting age falling; a test message gets its reply.

## After
Note how long customers waited. If dead letters appeared, go to runbook 3.

## Gaps
`private.queue_stats()` is granted to `app_worker` only: run it as the database owner. No alert wiring yet. Capacity limits were never measured (load scenarios (a) and (e) in `loadtests/README.md` are written, not run).
