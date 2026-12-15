# Phase 106 (old name 36 part 4): the payment routes and wiring; written, partly tested, NOT run with vitest

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Brief item 427. Old phase 36 is now complete in code (103 to 106).

## 1. What was built
- Five routes under `/v1/shops/:shopId/payments`: open, list for an order, read one, review (confirm or reject a proof), cancel.
- Strict requests: no status, level, amount, currency, shop or person can be sent. The answer never shows the picture id, the key or who confirmed.
- No route for a customer's proof, the expiry or refunds.
- Wired in `app.ts` (503 until the database is set) and `server.ts`.
- docs/02 section 74, docs/06 row, route tests and guard tests.

## 2. Tested
Schema tests (4), guard tests (8) and the five route handlers against a stand-in for express all passed in a plain harness. The earlier 50 service tests still pass.

## 3. NOT tested
`routes/payments.test.ts` (needs express, supertest, jose), vitest itself, the real typecheck of the route, lint, knip, migration 46 and the SQL tests.

## 4. Open (your decisions and two gaps)
1. Gap: cancelling an ORDER does not cancel its payment yet.
2. Gap: nothing sends a customer's proof picture to the service yet.
3. Proof picture: keep 7 years with the payment, or the 90 day media rule? (item 425 f)
4. The first real run is overdue: migrations 39 to 46, SQL tests, vitest, typecheck. Send the errors.

## 5. Next
Phase 107 (old 37): payment gateway adapter framework and the first Pakistani gateway.
