# Phase 241: prepaid top-up, the base

## Built
- Migration 92, usage counting spends the balance above the plan limit, admin route /billing/topups, tests (usage.test.ts, usage_topups.sql).

## Tested
- Syntax check of the changed files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migration 92, SQL tests, CI.

## Open problems
1. Shops cannot buy or see a balance yet (242, 243).
2. Units do not expire: owner to confirm.
3. A refused or failed paid call that was already counted does not give the unit back (same as plan units).
