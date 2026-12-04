# Phase 33C-3b-2: the sweep of action proposals; written, partly run in a stand-in, NOT run on a database

Fifth part of phase 33C. Step list: 33C-1, 33C-2, 33C-3a, 33C-3b-1, 33C-3b-2 done; 33C-3b-3 (realtime event), 33C-4 (web inbox), 33C-5 (phone inbox) pending. Reports of earlier steps: `docs/history/`.

## 1. What was built
- Migration 37 `supabase/migrations/20261203130000_ai_proposal_sweep.sql`: column `ai_action_proposals.state_changed_at` (set by a trigger when the state changes; no role can write it), a partial index for the sweep, and `private.shops_with_stale_proposals(limit, lost_minutes)` (security definer, shop ids only, execute right for `app_worker` only, refuses under 5 minutes). Migration 36's transition table, rights and policies are NOT changed.
- `modules/ai/proposals/sweep.ts` (pure logic: `sweepShopBatch`, `sweepDecision`) and `sweep-repo.ts` (SQL: lock with `for update skip locked`, move only from the state read, audit as `system`).
- New scheduled queue `maintenance.proposal_sweep` (every 5 minutes, platform scope; the catalog now has 12 queues): task in `jobs/maintenance.ts`, wired in `worker.ts`, added to `isolation/registry.ts` `JOB_TYPES`.
- What it does: `proposed` past its time -> `expired`; `approved` past its time -> `expired`; `executing` for over 15 minutes -> `failed` with `execution_lost`. One audit row per move (`ai.proposal.expire` or `ai.proposal.fail`, tool key, agent and run ids, reason, no input).
- Tests: `sweep.test.ts` 9, `sweep-repo.test.ts` 6, `sweep.guard.test.ts` 10 (includes migration 37 text checks), 6 new cases in `jobs/maintenance.test.ts`; SQL test `supabase/tests/ai_proposal_sweep.sql` (added to `run-all.sh`).
- Docs: docs/05 section 7.2d, docs/02 scheduled jobs, brief (items 405 and 406, tables, state, log).

## 2. Why `failed` and not a retry
The tool's effect and the move to `executed` are one transaction (33C-3b-1, B). A row still `executing` that nobody holds never committed it, so the effect did not happen. A retry could run a tool twice, so the person asks the assistant again. This is true only for tools whose whole effect is a database write in that transaction (every tool so far). A tool that calls an outside service needs an idempotent call by the key `proposal:<id>` and a new look at the sweep.

## 3. Tested
In the plain node stand-in (not real vitest): all new tests pass; `maintenance.test.ts` all pass; the queue names equal `JOB_TYPES`; the neighbour guards of proposals pass; `isolation.guard.test.ts` 13 of 14 (the one failure is `toBeDefined` missing in my shim).

## 4. NOT tested
Real vitest, typecheck, lint, knip, migration 37, the SQL test, the worker start (it creates the cron queue), a real lost `executing` row. The SQL test needs a superuser connection (it moves the clock with `session_replication_role = replica`).

## 5. Open
- Nobody tells the person that a proposal expired: realtime event 33C-3b-3, then the inboxes 33C-4 and 33C-5.
- A lost row is a warning line in the log, not an alert (alerts are phase 53).
- A `failed` or `expired` proposal cannot be retried.
