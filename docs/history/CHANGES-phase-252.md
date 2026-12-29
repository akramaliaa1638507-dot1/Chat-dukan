# Phase 252: support access

## Built
- Migration 100; `/v1/shops/:shopId/support-access`; `POST /v1/admin/support/view`; owner screen (web and phone); view box on `/admin/shops`; English and Urdu; SQL and service tests.

## Tested
- Syntax check of the changed TypeScript files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 100, SQL tests, build, CI. No screen was opened.

## Open problems
1. A suspended shop cannot grant access, because its members are locked out.
2. The view shows settings and counts only, so it cannot debug a single chat or order.
3. No notice to the owner when staff look; they see it on the screen.
