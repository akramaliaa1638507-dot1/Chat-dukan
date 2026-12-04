# Phase 33A-3a: bounded loop, written, partly run in a stand-in

Third step of phase 33A. 33A-3 is split by Claude (brief item 363): 33A-3a this step, 33A-3b the job and run rows, 33A-3c the rest. 33A-2 report: `docs/history/CHANGES-phase-33a-2.md`.

## What changed
- `backend/src/modules/ai/runtime/types.ts`, `bounds.ts`, `loop.ts`, `index.ts`: the bounded loop over ports. Checks wall time, stop check, steps, cost and tokens before every model call; budget again before tools run; ends with a status and an end reason code; `needsHuman` unless the run succeeded.
- `backend/src/modules/ai/tools/executor.ts`, `store.ts`: a recorded call under the same key with another tool or input hash now throws (a key never means two calls). `findCall` also reads `tool_key` and `input_hash`.
- Tests: new `runtime/bounds.test.ts`, `loop.test.ts`, `loop.guard.test.ts`; changed `tools/executor.test.ts`, `store.test.ts`.
- docs/05 section 7.1b, docs/06 row 33A-3a, PROJECT-BRIEF.md (items 363 to 365).

## Not changed
No job, no run row, no route, no migration. Nothing starts the loop yet.

## Behaviour to know
Default bounds: 6 steps, 10 tool call attempts, 3 calls per answer, 20000 tokens, 60 seconds. The cost bound comes from the shop budget (no default). A final answer is accepted even if it used up the budget; an expensive answer never runs tools.

## Checked / not run
38 loop tests, 46 executor, store, redaction and guard tests and 7 migration guard tests passed in plain node against a stand-in for vitest and zod. NOT run: real vitest, typecheck, lint, knip, the SQL.
