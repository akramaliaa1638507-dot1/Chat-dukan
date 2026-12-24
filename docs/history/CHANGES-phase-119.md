# Phase 119 (old name 39, part 3c): the order and the payment react to the delivery

Date: 2026-12-12. Owner wrote: "Next". Backend only. No migration, no route, no screen.

## 1. What was built

- `backend/src/modules/orders/fulfilment.ts`: `startFulfilling` (confirmed to fulfilling), `commitDelivered` (stock holds become a sale), `completeIfPaid` (fulfilling to completed when a payment is confirmed). System only, one job transaction each, repeat-safe, audit row each.
- `payments/service.ts`: `confirmCodForDelivery`. Confirms the pending COD payment when the collected cash covers the total. A shortage stays pending and is written to the audit log.
- `deliveries/events.ts`: real handlers for `delivery.booked`, `status_changed`, `delivered`, `cod_settled`. `requested` and `failed` stay acknowledged.
- Wiring in `worker.ts`. `knip.json` no longer ignores the deliveries index.
- `payments.guard.test.ts` now allows two confirm sites (the merchant's review, and this system path for COD only). This is on purpose.
- Docs: docs/02 section 79, docs/06 row 119, brief item 440.

## 2. What was tested

Plain stand-in (not vitest, zod 3): 20 new tests passed (8 handler, 8 fulfilment, 4 payments COD). 97 of 99 in all; the 2 failures are gaps of the stand-in in old tests. Strict tsc found one real error (fixed).

## 3. What was NOT tested

Real vitest, lint, knip, any SQL. Not known: whether the order trigger and the payment trigger accept these system moves. Nothing from phases 39 to 119 ran in CI or on a database.

## 4. Problems still open

- Gap: a payment confirmed AFTER delivery (late wallet proof) writes no event, so its order stays `fulfilling`. Fix: a `payment.confirmed` event and a handler. Owner decides when.
- Owner questions: what to do with a cash shortage; proof of delivery; how many failed attempts are allowed.
- Next: phase 120, the delivery screens.
- Run CI once: migrations 39 to 49 are still untested.
