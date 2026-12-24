# Phase 121 (old name 39A, part 1): read-only reports for the merchant AI (migration 50)

Date: 2026-12-12. Owner wrote: "Next", and approved the four way split of old phase 39A. Database only. No backend code, no tool, no screen.

Old phase 39A is now four phases: 121 reports (this), 122 insight tools, 123 drafting and refund recommendations, 124 screens. Every later number moved forward by 3.

## 1. What was built

- `supabase/migrations/20261213120000_ai_reports.sql`: six read-only functions in `private` (sales, payments, cash on delivery, refunds, returns, deliveries) and a guard.
- Rules: no shop argument; only an AI run (actor `ai`) in a shop; a period of 1 to 366 days; only counts, sums, times and codes (no id, name, contact or free text); changes nothing; executable by the worker only.
- `supabase/tests/ai_reports.sql` and its line in `run-all.sh`; `backend/src/modules/ai/ai-reports.migration.guard.test.ts`.
- Docs: docs/02 section 81, docs/06 row 121, brief item 442.

## 2. What was tested

Plain stand-in (not vitest): the migration guard test passed, 8 of 8. Nothing else could be run.

## 3. What was NOT tested

The migration and the SQL test were never run on a database. Real vitest, lint, knip. Nothing from phases 39 to 121 ran in CI or on a database.

## 4. Problems still open

- Phase 122 next: the tools that call these functions (and compute rates from two reports).
- The reports return no ids, so a refund recommendation (phase 123) needs its own decision about which ids the AI may see.
- Owner questions: proof of delivery, how many failed attempts are allowed, what to do with a cash shortage, a late confirmed wallet payment, a riders list and an orders list.
- Run CI once: migrations 39 to 50 are still untested.
