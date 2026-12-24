# Phase 114 (old name 38, part 5): refund and return routes

Date: 2026-12-11. Owner wrote: "Next". No migration. Old phase 38 is now complete in code.

## 1. What was built

- API contracts: `shared/src/refunds/api.ts`, `shared/src/returns/api.ts` (strict, snake case).
- Routes: `/v1/shops/:shopId/refunds` (open, list, read, approve, reject, complete, fail) and `/v1/shops/:shopId/returns` (open, list, read, approve, reject, receive, close). Reading needs `payments.read` or `orders.read`; every change needs `refunds.approve`. The AI and the system have no route.
- Wiring in `app.ts`, `server.ts`; knip no longer ignores the two module indexes.
- Cancelled paid order: when `order.cancelled` arrives, the worker cancels the waiting payments and then opens a refund request for what is left of each paid payment (system, for the merchant to approve). Nothing is approved by itself.
- Tests: route tests, route guard test, event test, extra service tests.
- Docs: docs/02 section 75.5, docs/06 row 114, brief item 435.

## 2. What was tested

Plain stand-in for vitest (not the real vitest): service, event and guard tests passed. The text guard tests of the routes passed.

## 3. What was NOT tested

`routes/refunds.test.ts` and `routes/returns.test.ts` never ran (express, supertest and jose are not available here). Real vitest, lint, knip, any SQL on PostgreSQL.

## 4. Problems still open

- Nothing from phases 39 to 114 has run in CI or on a database. Please run CI before phase 115.
- The return window is not in the settings route or screens (7 days applies).
- No screens (web, phone) for refunds and returns yet.
- Nothing schedules `closeStale`.
