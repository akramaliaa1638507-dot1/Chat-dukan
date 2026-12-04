# Phase 33B-1: assistant threads, merchant run start and end, written, SQL never run

First of three steps of phase 33B (brief item 379). Report of 33A-3c-2: `docs/history/CHANGES-phase-33a-3c-2.md`.

## What changed
- Migration `supabase/migrations/20261130120000_ai_assistant_threads.sql`: tables `ai_assistant_threads` (private to the owner) and `ai_assistant_messages` (append only, one answer per run), triggers, rights, row security, and `private.member_permissions(shop, user)`.
- `backend/src/modules/ai/runtime/`: `assistant-store.ts`, `merchant-prepare.ts` (human principal with the permissions of the person now, 10 earlier messages), `merchant-finish.ts` (stores the answer or a safe fixed text), `pg.ts` (one handler for both agent kinds), `run-store.ts` (`principalUserId`), `index.ts`. `worker.ts`: one new dependency.
- Registries: `isolation/registry.ts`, `isolation_suite.sql`, `privacy/data-map.ts`; `supabase/tests/run-all.sh`.
- Tests: new `merchant.test.ts`, `assistant-threads.guard.test.ts`, `supabase/tests/ai_assistant_threads.sql`; changed `handler.guard.test.ts`, `run-store.test.ts`, `data-map.guard.test.ts` and four fixtures.
- docs/01 (section "Assistant threads"), docs/05 section 7.1g, docs/06 row, PROJECT-BRIEF.md (items 379 to 381).

## Faults of earlier steps fixed (item 380)
`prompt_versions` and `ai_tool_calls` in the data map, and the two run tables still listed as PLANNED. These failed on the unchanged tree in the plain stand-in too.

## Not changed
No route, no job that starts a merchant run, no context provider, no screen, no tool. A merchant run would now run for real, but nothing starts one.

## Checked / not run
53 more tests passed than before in plain node; no test fails because of this step (the 50 that fail are stand-in gaps, the same as on the unchanged tree). NOT run: real vitest, typecheck, lint, knip, any SQL, the worker start.
