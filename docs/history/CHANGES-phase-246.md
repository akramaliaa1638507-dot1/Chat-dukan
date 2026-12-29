# Phase 246: staff see a shop's use

## Built
- Migration 94, admin route /billing/usage, usage box on /admin/shops, supabase/tests/billing_flow.sql. The shop view and staff view share one calculation.

## Tested
- Syntax check of the changed files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migration 94, SQL tests, CI (241 to 246).

## Open problems
1. Old 51 asks for AI kill switches and budgets screens for staff: not checked or built yet.
