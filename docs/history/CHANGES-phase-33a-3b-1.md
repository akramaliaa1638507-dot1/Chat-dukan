# Phase 33A-3b-1: the agent.run job, written, partly run in a stand-in

Fourth step of phase 33A. 33A-3b is split by Claude (brief item 366): 33A-3b-1 this step, 33A-3b-2 the model port of the AI gateway. 33A-3a report: `docs/history/CHANGES-phase-33a-3a.md`.

## What changed
- `backend/src/modules/ai/runtime/handler.ts`: the `agent.run` job. Reads the run, counts the attempt, closes without running when the agent is paused, there is no model or nothing to run, runs the loop with bounds from the shop budget and the run's own counters, checks the kill switch before every model call, writes counters after every step, closes the run and runs `onFinished` in one transaction. The last try, or a permanent error, closes the run as failed (`attempts_exhausted`).
- `runtime/run-store.ts`: the SQL (read run, count attempt, progress with `greatest`, finish, recorded calls, bounds from the budget). `runtime/pg.ts`: wiring, with no model yet. `runtime/index.ts`: exports.
- `runtime/types.ts`, `loop.ts`: `resumeFrom` and the end reason `attempts_exhausted`.
- `backend/src/worker.ts`: the `agent.run` registration (queue `agent.run`, AI work, 3 tries).
- CHANGE TO MIGRATION 32 (unapplied): columns `attempts`, `last_attempt_at`, `correlation_id`; guards and grants updated; SQL test, guard test, docs/01 changed to match (brief item 367).
- Tests: new `runtime/handler.test.ts`, `run-store.test.ts`, `handler.guard.test.ts`; changed `loop.test.ts`, `loop.guard.test.ts`, `tools/executor.guard.test.ts`, `agent-runs.guard.test.ts`.
- docs/05 section 7.1c, docs/06 row 33A-3b-1, PROJECT-BRIEF.md (items 366 to 369).

## Not changed
Nothing creates an `agent.run` event or a run row yet. No model, no message building, no hand-over, no screen.

## Behaviour to know
With no model wired every run closes as stopped at no cost. No budget row means a cost bound of 0. A resumed run is told which calls were already made, without their results.

## Checked / not run
77 runtime tests, 46 tools tests and the migration guard passed in plain node against a stand-in for vitest and zod. NOT run: real vitest, typecheck, lint, knip, the migration, the SQL, the worker start.
