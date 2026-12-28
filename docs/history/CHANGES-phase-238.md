# Phase 238: paying our fee by hand

## Built
- Migration 91, modules/billing/manual.ts, shop routes /billing/manual, admin routes /billing/claims, tests, env BILLING_MANUAL_INSTRUCTIONS.

## Tested
- Syntax check of the changed files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migration 91, CI.

## Open problems
1. No screens yet (239, 240).
2. Staff check the money themselves; nothing is verified automatically.
3. Claims are deleted with the shop; keeping payment records for accounting is not decided.
4. No notice is sent when a claim arrives or is decided.
