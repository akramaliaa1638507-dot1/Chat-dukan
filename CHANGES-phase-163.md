# Phase 163: closed or suspended shop stops (MIGRATION 63). NOT RUN.
New: supabase/migrations/20261226120000_shop_running.sql; supabase/tests/shop_running.sql; backend/src/jobs/{shop-running,shop-running.test}.ts; backend/src/identity/shop-active.test.ts; backend/src/shop-stops.guard.test.ts
Changed: supabase/tests/run-all.sh, backend/src/jobs/runtime.ts (+ runtime.test.ts), backend/src/worker.ts, backend/src/identity/middleware.ts, backend/src/test-support/job-harness.ts, docs/13-account-deletion.md, PROJECT-BRIEF.md, this file.
Decision to confirm: events of a suspended shop are dropped, not kept.
