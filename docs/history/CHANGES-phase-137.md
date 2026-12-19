# Phase 137 (old 39B part 8): the assistant asks for a person
Migration 55. NOT run (no node_modules, no database): migration, SQL tests, vitest, typecheck, lint, knip, Expo, device.

New: supabase/migrations/20261218120000_ai_request_human.sql; supabase/tests/ai_request_human.sql (+ run-all.sh); backend/src/modules/ai/tools/conversation-handoffs.ts (+ test); backend/src/modules/ai/ai-request-human.migration.guard.test.ts.
Changed: worker.ts; shared ai-setup/api.ts (catalog, limit); ai-notes contract, repo, route, privacy export (`kind`); both set-up panels (limit text by name); both conversation panels (banner, badge); en.ts, ur.ts; tests (service, catalog, guards, api); docs/06; PROJECT-BRIEF.md.

Checked in the code: the AI inbound path answers only when ai_mode is `on` (inbound.ts line 206). Confirm on the first real run.
