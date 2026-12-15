# Phase 111 (old name 38, part 2): refund and return tables

Date: 2026-12-10. Owner wrote: "Next". Migration 47.

## 1. What was built

- `supabase/migrations/20261210120000_refunds_returns.sql`: tables `refunds`, `returns`, `return_items`, `refund_events`, `return_events`; triggers that repeat the move tables of phase 110; the sum rule in the database (payment row locked); the trigger that adds a completed refund to the payment; the payment trigger replaced so that is the only way; rights and row security.
- Privacy: `refundsHandler` (export only), data map entries, isolation registry and suite.
- Tests: `supabase/tests/refunds.sql` (in run-all.sh), `refunds-migration.guard.test.ts`, `refunds-handler.test.ts`, one data map case.
- Docs: docs/01, docs/02 section 75.3, docs/06 row 111, brief item 432.

Main rules: the AI can only open a request (codes, no free text). A merchant needs `refunds.approve`. Refunds never exceed the payment, checked in the database. A completed refund moves the payment to partly refunded or refunded, and nothing else can.

## 2. What was tested

Plain stand-in for vitest (not the real vitest): 87 of 87 (rules, contract, migration guard, handler, earlier payment rules). Strict typecheck of the handler and its test: no error.

## 3. What was NOT tested

The migration and `refunds.sql` have never run on PostgreSQL. Also not run: `payments.sql` against the replaced trigger, real vitest, lint, knip.

## 4. Problems still open

- Run migration 47, then `refunds.sql` and `payments.sql`; send the errors (expect small fixes).
- Return window setting still missing (default 7 days?).
- Service (112) must check: window, AI limit of 10 a day, returned quantities over several returns, stock.
- Retention 7 years for refunds and returns is an assumption.
