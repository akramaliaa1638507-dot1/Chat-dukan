# Phase 180a: logistics exception tools

New: migration 69, `ai/tools/logistics-exceptions.{ts,test.ts}`.
Changed: `worker.ts`, isolation registry and SQL suite, data map, docs/16, PROJECT-BRIEF.md.
Not run: migration, vitest, typecheck, lint. No SQL test yet.

## 180b
New: `ai/runtime/logistics-run.{ts,test.ts}`. Changed: `start-run.ts`, `pg.ts`, `worker.ts`, docs/16, PROJECT-BRIEF.md.
Not run: vitest, typecheck, lint.

## 180c
New: `routes/ai-logistics.ts`, `ai/runtime/logistics-api.ts`. Changed: app, server, isolation registry, budget kinds and texts, docs/16, PROJECT-BRIEF.md.
Not run: vitest, typecheck, lint. No route or SQL test.
