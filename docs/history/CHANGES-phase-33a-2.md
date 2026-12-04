# Phase 33A-2: tool executor, written, partly run in a stand-in

Second step of phase 33A. 33A-1 report: `docs/history/CHANGES-phase-33a-1.md`.

## What changed
- `backend/src/modules/ai/tools/executor.ts`: the executor. Idempotency key, run check, registered and forbidden check, strict input, `evaluateToolAccess`, limits of a bounded_write tool, sensitive tools refused until 33C, tool run in a savepoint, record plus counter plus audit row (actor `ai`) in the same transaction, result as untrusted data.
- `backend/src/modules/ai/tools/store.ts`: the SQL store and `createPgToolExecutor` (one `inAgentTx` per call).
- `backend/src/modules/ai/tools/redact-input.ts`: the redacted copy of a tool input (no free text).
- `backend/src/modules/ai/tools/registry.ts`: `ToolContext` and an optional `execute` on a tool definition.
- CHANGE TO MIGRATION 32 (not applied anywhere): guards accept actor `system` or `ai`; failed calls may store a reason code. SQL test, guard test and docs changed to match (brief item 360).
- Tests: new `executor.test.ts`, `store.test.ts`, `redact-input.test.ts`, `executor.guard.test.ts`; changed `agent-runs.guard.test.ts`.
- docs/05 section 7.1a, docs/01, docs/06 row 33A-2, PROJECT-BRIEF.md (items 360 to 362).

## Not changed
No route, no job, no registered tool: nothing calls the executor yet (33A-3).

## Behaviour to know
A sensitive tool is refused until action proposals exist (33C). A duplicate call returns only its outcome. The call index must be the recorded calls of the run plus one.

## Checked / not run
45 tests of the executor, store, redaction and guard, and 7 of the migration guard, passed in plain node against a stand-in for vitest and zod. That run found a real bug (failed calls would have been refused by the database). NOT run: real vitest, typecheck, lint, knip, the migration, the SQL tests.
