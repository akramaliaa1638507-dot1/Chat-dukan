# Phase 134 (old 39B part 5): internal note tool and table (dormant)
Migration 54. No screen. Not in the grantable catalog. NOT run (no node_modules, no database): migration, SQL test, vitest, typecheck, lint, knip.

New:
- supabase/migrations/20261217120000_ai_notes.sql (table `ai_notes`, function `private.ai_add_note`)
- supabase/tests/ai_notes.sql (+ run-all.sh)
- backend/src/modules/ai/tools/conversation-notes.ts (+ test)
- backend/src/modules/privacy/ai-notes-handler.ts (+ test)
- backend/src/modules/ai/ai-notes.migration.guard.test.ts

Changed: worker.ts (registers the tool), privacy/index.ts, privacy/data-map.ts (real entry, planned entry removed), isolation/registry.ts, supabase/tests/isolation_suite.sql, docs/01, docs/06, PROJECT-BRIEF.md.
