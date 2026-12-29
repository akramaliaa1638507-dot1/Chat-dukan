# Phase 248: staff limits hold

## Built
- Migration 96: a budget set by staff is a ceiling for the shop owner; staff can remove it (`POST /v1/admin/ai/budget/release`, button on `/admin/ai`).
- Shop AI limits screen (web and phone) shows that our team stopped the AI, and the ceiling. English and Urdu.
- Tests added to `supabase/tests/admin_ai.sql` and the limits service test.

## Tested
- Syntax check of the changed TypeScript files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migrations 95 and 96, SQL tests, build, CI (247, 248). No screen was opened.

## Open problems
1. No screen for the company AI budget (phase 249).
2. Budgets staff set before migration 96 get no ceiling until saved again.
