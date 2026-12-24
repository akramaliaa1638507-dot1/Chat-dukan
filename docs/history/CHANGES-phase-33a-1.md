# Phase 33A-1: agent run and tool call records, written, not run

First step of phase 33A (shared agent runtime, backend only). 33A is split by Claude (brief item 357): 33A-1 this step, 33A-2 tool executor, 33A-3 loop and `agent.run` job. 33-3B report: `docs/history/CHANGES-phase-33-3b.md`.

## What changed
- Migration `supabase/migrations/20261122150000_ai_agent_runs.sql`: tables `ai_agent_runs` and `ai_tool_calls`, three guard triggers (only a background job writes, a run starts empty for an active agent, a finished run never changes, counters never go down, tool calls numbered without gaps), rights (no delete for anyone, tool calls append only, the API only reads), row policies for the shop of the transaction.
- `supabase/tests/ai_agent_runs.sql` (added to `run-all.sh`), `isolation_suite.sql` entries.
- `backend/src/isolation/registry.ts`, `backend/src/modules/privacy/data-map.ts`: the two tables.
- `backend/src/modules/ai/agent-runs.guard.test.ts`: text checks over the migration.
- docs/01 section "Agent run records", docs/06 row 33A-1, PROJECT-BRIEF.md (items 357 to 359).

## Not changed
No application code writes to the new tables yet. No route, no screen.

## Behaviour to know
One trigger starts one run. One thread has one running run. Hard ceiling of 100 steps and 100 tool calls in the database. The tool input is stored only as a hash and a redacted copy.

## Checked / not run
Plain node regex checks over the migration text only (rights, policies, actor checks, columns). NOT run: the migration, the SQL tests, vitest, typecheck, lint, knip.
