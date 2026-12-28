# Phase 230: plans API and admin

## Built
- Shop: GET /v1/shops/:shopId/billing (permission billing.read): plan, status, end date, use and limit per meter. Voice in minutes.
- Admin: /v1/admin/billing: list and save plans, list shops with their plan, set a subscription, set or clear a shop exception.
- Migration 87 `20270119120000_plans_admin.sql`: admin database functions and a change log. Every change needs a reason.
- shared/src/billing.ts, registry, privacy data map, isolation suite, docs/23, tests (service.test.ts, plans_admin.sql).

## Tested
- Syntax check of the changed TypeScript files, and scripts/security-scan.mjs (no findings).

## NOT tested
- Typecheck, lint, vitest, build, migration 87, SQL tests, CI.

## Open problems
1. The end of a paid period is not enforced and the period does not move forward by itself: an active subscription stays active with the same counters until someone changes it.
2. Roles are Claude's proposal: read support, finance, super_admin; change finance, super_admin.
3. The change log has no read route. There is no admin screen (API only). 231 and 232 are the shop screens.
