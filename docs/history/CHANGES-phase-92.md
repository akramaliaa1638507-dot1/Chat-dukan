# Phase 92 (old name 33D part 4a): the platform AI runs; written, NOT run on a database

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`.

## 1. Split announced
Old 33D part 4 (the platform agent path) did not fit one reply. It is now phases 92 (database, this one), 93 (gateway platform path) and 94 (report narrative and consistency check). Every later phase number moved forward by 2 (brief section 0B).

## 2. What was built (migration 41 `20261205120000_platform_ai_runs.sql`)
- `public.platform_ai_runs`: the AI calls of the platform Company AI, no shop, closed to every backend role, append only.
- `private.record_platform_ai_run`: the only write path (worker only, system or AI actor, platform agent only).
- `private.ai_platform_budget_check`: fails closed, platform budget rows only, USD cost only.
- `platform_ops.ai_usage_daily` replaced: platform calls now appear in the usage and cost reports (same 16 columns).
- Registry, data map and isolation suite rows for the new table; the cost report note says platform calls are included.
- Tests: `platform-ai-runs.migration.guard.test.ts` (6) and `supabase/tests/platform_ai_runs.sql` (added to `run-all.sh`).
- Docs: docs/01 section "Platform AI runs". Brief: item 413, tables, log.

## 3. Tested
In a plain node stand-in: the 6 new guard tests and the 23 tests of phase 91 pass (29).

## 4. NOT tested
Migration 41 and the SQL test (never run), the real vitest, typecheck, lint, knip, and the existing registry and data-map guard tests (they need the project packages).

## 5. What you must do
1. Confirm: the platform budget currency is USD.
2. A platform budget row (`ai_budgets`, scope `platform`, agent kind `company_assistant`) must be added by a person before any platform call is allowed. Without it every platform call is refused.

## 6. Next
Phase 93: the gateway platform path (a platform call is no longer refused; it uses the platform kill switch, this budget check and this run record). Then phase 94: the report narrative. The two owner decisions of phase 89 (admin sign-in, which staff may enter costs) are now needed before phase 96 (the admin routes).
