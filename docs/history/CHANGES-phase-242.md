# Phase 242: top-up packs

## Built
- Migration 93, packs admin API, buying a pack with a manual payment claim, tests (manual.test.ts, topup_packs.sql).

## Tested
- Syntax check of the changed files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migration 93, SQL tests, CI.

## Open problems
1. No screens for packs or balance (243).
2. Units work only while a plan is in force; a shop can still buy a pack without one.
3. Packs can be bought by manual payment only, not through Paddle.
