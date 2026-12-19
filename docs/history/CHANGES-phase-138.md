# Phase 138 (old 39B part 9): stock count correction tool (dormant)
Migration 56. No screen. Not in the grantable catalog. NOT run (no node_modules, no database): migration, SQL test, vitest, typecheck, lint, knip.

New: supabase/migrations/20261219120000_ai_count_correct.sql; supabase/tests/ai_count_correct.sql (+ run-all.sh); backend/src/modules/ai/tools/inventory-corrections.ts (+ test); backend/src/modules/ai/ai-count-correct.migration.guard.test.ts.
Changed: backend/src/worker.ts (registers the tool), docs/06, PROJECT-BRIEF.md.

Next: phase 139, the units limit in the set-up and on both screens (mockup first).
