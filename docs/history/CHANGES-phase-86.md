# Phase 86 (old name 33C-3b-3): live signals for action proposals; written, partly run in a stand-in, NOT run on a database

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`.

## 1. What was built
- Migration 38 `supabase/migrations/20261203140000_ai_proposal_signals.sql`: one signal `{"kind":"proposal","id"}` on the private channel `shop:<shop id>:proposals` when a proposal is created or its `status` changes. The decision, the execution and the sweep all signal, with no extra code. Only a member with `ai.use` of that shop may listen (policy on `realtime.messages`); no client can send; a failed send never blocks the change.
- `shared/src/realtime/adapter.ts`: `proposalsTopic` and `isProposalSignal` (for the approval screens, phases 87 and 88).
- Tests: `shared/src/realtime/proposal-signals.guard.test.ts` (7), 2 new cases in `realtime.test.ts`, SQL test `supabase/tests/ai_proposal_signals.sql` (in `run-all.sh`).
- Docs: docs/02 section 39.1, docs/05 section 7.2e. Brief: section 0B now says how the remaining phases will split (an estimate), items 407, the table and the log.

## 2. Tested
In the plain node stand-in: the new guard test (7) and the old `realtime.guard.test.ts` (14) pass.

## 3. NOT tested
Real vitest (the 2 new cases in `realtime.test.ts` need fake timers my stand-in does not have), typecheck, lint, knip, migration 38, the SQL test (needs Supabase Realtime), a real signal reaching a client.

## 4. Open
- The screens that listen: phase 87 (web) and phase 88 (phone), with a slow poll as safety net.
- Migrations 35 to 38 are not run yet; six phases of code now sit on migration 36.
