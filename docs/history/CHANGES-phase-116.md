# Phase 116 (old name 39, part 2): delivery tables

Date: 2026-12-12. Owner wrote: "Next". Migration 49.

## 1. What was built

- `supabase/migrations/20261212120000_deliveries.sql`: tables `deliveries` and `delivery_events`; a trigger that repeats the 28 moves of phase 115; one active delivery per order; the cash on delivery rules in the database; the history written by a trigger; rights and row security (a rider sees and moves only his own deliveries).
- Privacy: `deliveriesHandler` (export only), data map (kept 7 years), isolation registry and suite.
- Tests: `supabase/tests/deliveries.sql` (in run-all.sh), `deliveries-migration.guard.test.ts`, `deliveries-handler.test.ts`, one data map case.
- Docs: docs/01 section 10, docs/02 section 76.4, docs/06 row 116, brief item 437.

Main rules: only the moves of the table, by the right actor. A rider moves only his own delivery. The AI changes nothing. Cash is recorded once and comes before `delivered`. The settlement is the merchant's, once.

## 2. What was tested

Plain stand-in for vitest (not the real vitest): 19 of 19 new tests passed (migration text guard, handler).

## 3. What was NOT tested

The migration and `deliveries.sql` have never run on PostgreSQL. Also not run: real vitest, lint, knip.

## 4. Problems still open

- Run migration 49, then `deliveries.sql`; send the errors (expect small fixes on the first run).
- Proof of delivery (customer code or photo): not stored, no decision.
- The rule for how many failed attempts are allowed: none.
- The service (117) must do the order's reaction, the COD payment confirmation after settlement, and the checks the database cannot see.
- Nothing from phases 39 to 116 has run in CI or on a database.
