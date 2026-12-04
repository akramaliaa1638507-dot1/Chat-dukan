# Phase 29B: shadow replay (written, not run)

Second step of phase 29. Code only: no migration, no route, no table, no screen. Owner option (b) of item 312 (default): no customer text is kept.

## New files
- `backend/src/modules/ai/shadow/replay.ts`, `service.ts`, `index.ts`
- `backend/src/modules/ai/shadow/replay.test.ts`, `shadow.guard.test.ts`

## Changed files
- `knip.json` (ignore entry for `shadow/index.ts`), `docs/02` section 59, `docs/06` row 29B, `PROJECT-BRIEF.md` (items 315 to 317).

## Not run
Typecheck, lint, build, knip and the real vitest run. The tests ran in plain node with a stand-in (brief item 317).
