# Phase 31A: audio call of the AI gateway (written, not run)

First step of phase 31 (voice notes): the gateway can transcribe. No route, job or screen yet.

## New files
- `supabase/migrations/20261122120000_ai_audio.sql`, `supabase/tests/ai_audio.sql`
- `backend/src/modules/ai/gateway/gateway.transcribe.test.ts`, `gateway.audio.guard.test.ts`

## Changed files
- `backend/src/modules/ai/gateway/types.ts`, `cost.ts`, `gateway.ts`, `sql-ports.ts`, `sql-ports.test.ts`
- `supabase/tests/run-all.sh`, `docs/01` (audio section), `docs/02` section 61, `docs/06` row 31A, `PROJECT-BRIEF.md` (items 323 to 326)

## Before it can work
Owner tasks (brief item 325): add the audio model row with a checked price and the audio route row.

## Not run
Typecheck, lint, build, the real vitest run, the migration and the SQL checks. See brief item 326.
