# Phase 127: the refund list by status (backend, no migration)

Date: 2026-12-15. Owner chose "number 2" (a screen to approve refund requests), saw the mockup of the Refunds screen and approved it and the plan: 127 backend list, 128 web Refunds screen, 129 phone screens (advice, set-up, refunds). Reason: the refund list could only be asked for one payment or one order, so no screen could show "all requests waiting".

## 1. What was built

- `GET /v1/shops/:shopId/refunds?status=requested,approved&limit=20`: the shop's refunds in one or more statuses (up to six, comma separated, unknown status is a 422), newest first, at most 50. It is a third kind of filter next to `payment_id` and `order_id`; exactly one kind per call, none is still a 422. Same permission as before (`payments.read`), no new route row.
- `shared/src/refunds/api.ts` (query schema), `modules/refunds/repo.ts` (`listByStatus`, uses the existing index `refunds_by_status`), `service.ts` (`listByStatus`, checks the statuses again), `routes/refunds.ts` (one more branch), fake repo, service test, route test, `shared/src/refunds/list-query.test.ts`. Docs: docs/02 refund routes line, docs/06 row 127, brief item 448.

## 2. What was tested

Plain stand-in (zod 4 like the project, not vitest): 48 tests (refund service incl. the new one, the list contract, the recommendation and set-up services) and 140 shared tests (contracts, view, screens guard, i18n, nav, RTL) pass; 31 route guard tests pass (refunds, recommendations, set-up).

## 3. What was NOT tested

Real vitest, lint, knip. The route test for the new filter (needs express, supertest, jose), the route file and the SQL (`status = any($2::text[])` on the real table) were not run. The database was never involved.

## 4. Problems still open

- The refund screen itself (128) and the phone screens (129).
- Refunds opened by the AI or the system show up in the same list (requested_by tells who); the screen will say so.
- Run CI once: migrations 39 to 52 are still untested.

Phase 127 complete. Write next for phase 128 (the Refunds screen on the web, as in the approved mockup).
