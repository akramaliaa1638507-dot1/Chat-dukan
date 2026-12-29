# Phase 247: staff AI controls

## Built
- Migration 95; routes `/v1/admin/ai`; web screen `/admin/ai`, and an AI box on `/admin/shops`; English and Urdu text; unit test and `supabase/tests/admin_ai.sql`.

## Tested
- Syntax check of the changed TypeScript files only.

## NOT tested
- Typecheck, lint, vitest, migration 95, SQL tests, build, CI. CI was green up to 246 (run #233).

## Open problems
1. The shop's own screen does not show that our team stopped its AI.
2. The owner can change a budget that staff set.
3. No screen for the company AI budget.
