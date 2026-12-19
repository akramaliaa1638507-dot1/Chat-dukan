# Phase 141 (old 39B part 11): follow-up task table and tool (dormant)
Migration 57. No screen. Not in the grantable catalog. NOT run (no node_modules, no database): migration, SQL test, vitest, typecheck, lint, knip.
(Phase 140 was the mockup and plan, approved by the owner.)

New: supabase/migrations/20261220120000_followup_tasks.sql; supabase/tests/followup_tasks.sql (+ run-all.sh); backend/src/modules/ai/tools/followup-tasks.ts (+ test); backend/src/modules/privacy/followup-tasks-handler.ts (+ test); backend/src/modules/ai/followup-tasks.migration.guard.test.ts.
Changed: worker.ts, privacy/index.ts, privacy/data-map.ts, isolation/registry.ts, supabase/tests/isolation_suite.sql, docs/01, docs/06, PROJECT-BRIEF.md.

Next: phase 142 (follow-up limit in the set-up and on both set-up screens, mockup first), then phase 143 (list and mark-done route, Follow-ups section on both conversation screens).
