# Phase 250: suspend and enable a shop

## Built
- Migration 98; `GET` and `POST /v1/admin/shops/state`; suspend box on `/admin/shops` (web only); English and Urdu; SQL test and service test.
- Uses the existing effect of `suspended` (phase 163).

## Tested
- Syntax check of the changed TypeScript files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 98, SQL tests, build, CI. The screen was not opened.

## Open problems
1. Messages and events that arrive while a shop is suspended are dropped, not queued.
2. Suspending does not pause the shop's subscription. Billing while suspended is not checked.
3. The owner is told only that the shop is not active. No email, no reason.
