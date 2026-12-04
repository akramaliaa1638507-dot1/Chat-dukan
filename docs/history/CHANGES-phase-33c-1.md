# Phase 33C-1: action proposals, database part (migration 36); written, NOT run on a database

First part of phase 33C, which is split into 33C-1 to 33C-5 (brief item 397). Report of 33B-3f: `docs/history/CHANGES-phase-33b-3f.md`. No service, no API, no screen: nothing creates a proposal yet.

## 1. What was built
- `supabase/migrations/20261203120000_ai_action_proposals.sql`: table `ai_action_proposals`, insert guard (backend only), update guard with the transition table, rights (API decides, worker creates and executes, nobody deletes), row security, the deferred foreign key from `ai_tool_calls.proposal_id`.
- `supabase/tests/ai_action_proposals.sql` (rights, creation, decision by a person only, no second decision, execute once, expiry), `isolation_suite.sql`, `run-all.sh`.
- `isolation/registry.ts` (table), `privacy/data-map.ts` (entry: subject `shop`, with an OPEN question, brief item 397 h), `proposals.migration.guard.test.ts` (6).
- docs/01, docs/05 section 7.2 note, docs/06 row.

## 2. Tested
Only the text guard test (6) in a plain node stand-in. No SQL was run.

## 3. NOT tested
Real vitest, typecheck, lint, knip, the migration, the SQL test, the isolation suite.

## 4. Open
- Steps 33C-2 to 33C-5 (service, API and execution and expiry, web inbox, phone inbox).
- The erase question of the proposal input (data map) before any proposal is created.
- The tool's own permission and the "not proposable" money rules must be enforced by the service.
