# Phase 93 (old name 33D part 4b): the gateway platform path; written, NOT run on a database

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`.

## 1. What was built
- Migration 42 `20261205130000_platform_gateway.sql`: `platform_ai_runs.status` also accepts `no_prompt`; new `private.ai_platform_limits(agent)` (worker only; null for any agent that is not the platform `company_assistant`). Migration 41 is unchanged.
- `gateway/gateway.ts`: a platform call is no longer refused. Same checks, same order as a shop call. Scope and agent kind must match (a forged mix is `scope_shape`). No call rate for the platform. Budget must be USD (`platform_currency`); a model price in another currency is `currency_mismatch`. Speech to text stays shop only (`platform_no_audio`).
- `gateway/sql-ports.ts`: `budget`, `limits` and `recordRun` answer for the platform through the three worker-only functions. The agent id is checked before the call.
- Docs: docs/01 "Platform gateway", docs/05 section 9.7a. Brief: item 414, tables, log.

## 2. Tested (plain node stand-in only)
New: `gateway.platform.test.ts` 12, `sql-ports.platform.test.ts` 8, `platform-gateway.migration.guard.test.ts` 5. All older gateway and migration 41 tests pass. A wider run over `modules/ai`: 91 files ok, 3 files fail only because my stand-in lacks some matchers, 1 skipped (missing package).

## 3. NOT tested
Migration 42 and `supabase/tests/platform_gateway.sql` (never run), real vitest, typecheck, lint, knip, any provider call.

## 4. Other changes
- Four old test files adapted (`platform_not_ready` is gone).
- An old guard test (`gateway.rate.guard.test.ts`, phase 33-2B-1) could never pass (it banned the words `not null`, which the migration's partial index uses). Fixed.

## 5. What you must do before a first platform call
1. Add a platform budget row (USD) in `ai_budgets`.
2. Add a model with a USD price and a route whose allowed kinds include `company_assistant`.
3. Set the platform agent `active` (it is seeded `disabled`).

## 6. Next
Phase 94: the report narrative (prompt, consistency check, the call, storing the report).
