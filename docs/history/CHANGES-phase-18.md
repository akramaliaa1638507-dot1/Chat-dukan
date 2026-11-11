# CHANGES-phase-18.md

Phase 18: job queue (pg-boss), outbox, retries, dead-letter list (B). Written, not built or run. Under the owner's testing policy NOTHING was executed: no tests, no migration, no install, no build.

## What was added
1. Migration 16 `supabase/migrations/20261112120000_job_queue.sql`: table `private.outbox_events` and nine functions (`enqueue_outbox_event`, `claim_outbox_events`, `complete_outbox_event`, `fail_outbox_event`, `purge_outbox_events`, `list_dead_letters`, `replay_dead_letter`, `queue_stats`, `shops_with_due_reservations`, `purge_request_keys`), schema `pgboss` for the worker role.
2. Worker service `backend/src/worker.ts` (`pnpm start:worker`), config `WORKER_DATABASE_URL`, `WORKER_DISPATCH_INTERVAL_MS`, log redaction for the new URL, dependency `pg-boss` (major 10).
3. `backend/src/jobs/`: `catalog.ts` (10 queues, job data and payload schemas), `outbox.ts`, `registry.ts` (handler registries, EMPTY), `dispatcher.ts`, `runtime.ts`, `maintenance.ts` (7 cron tasks), `dead-letters.ts`, `agent-run.ts`, `errors.ts`, `backoff.ts`, `queue.ts` (interface) and `pg-boss-queue.ts` (the only file that imports pg-boss).
4. Phase 17 files touched: webhook repo and inbox got a `read` (the job reads its event inside its own shop), fake updated.
5. Isolation: table `private.outbox_events` and the 10 job types in the registry, SQL suite registry row, data map entry, guard test updated.
6. Tests written: `backoff`, `catalog`, `outbox`, `dispatcher`, `runtime`, `maintenance`, `dead-letters`, `jobs.guard` (all under `jobs/`), stand-ins `fake-outbox.ts`, `fake-queue.ts`, `job-harness.ts`, SQL `supabase/tests/job_queue.sql` (added to `run-all.sh`).
7. Docs: docs/01 section 30, docs/02 section 36, docs/03 section 31, docs/06, supabase README, brief (row 18, assumption 31, items 146 to 153, log). The phase 17 report moved to docs/history.

## Exceptions (written reason)
Backend only, as the phase table says (B). No web or mobile screen.
Deviation from docs/02 section 6 item 2: rows own their retries, pg-boss runs each job once (one owner of attempts).

## Check first when you run it
1. `pnpm install`, then `pnpm typecheck`. If `jobs/pg-boss-queue.ts` fails, compare it with the installed pg-boss version (it is the only place).
2. `supabase/tests/job_queue.sql` and the isolation suite.
3. Start the worker against a local database with a test handler and watch one row run.
