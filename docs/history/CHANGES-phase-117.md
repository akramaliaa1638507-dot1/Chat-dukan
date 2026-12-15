# Phase 117 (old name 39, part 3a): delivery service

Date: 2026-12-12. Owner wrote: "Check project brief and start next phase 117". Backend only, no migration, no route, no screen.

Split announced before building (rule 2): old phase 39 is now five phases. 117 service (this), 118 routes and the reaction of the order and the payment, 119 screens. Later numbers moved forward by 1 (brief section 0B).

## 1. What was built

- `backend/src/modules/deliveries/`: `schemas.ts`, `repo.ts`, `service.ts`, `index.ts`.
- Calls: open, assign, pickUp, startTransit, recordCash, deliver, fail, returnBack, cancel, settle, courierReport, get, list, listForOrder, history.
- Merchant or rider is told from the member's permissions (same rule as the trigger). A rider moves only his own delivery.
- Cash first: with cash due, delivered is refused until the cash is recorded. Shortage or excess is recorded with its size.
- Every move: rules of phase 115, version and status in the write, `delivery.*` outbox events and an audit row in one transaction. Settlement writes `delivery.cod_settled`.
- The AI has no call here. The service never writes an order or a payment.
- Docs: docs/02 section 77, docs/06 row 117, brief item 438, `knip.json` (module index ignored until phase 118).

## 2. What was tested

Plain stand-in (not vitest, zod 3 not zod 4): 28 of 28 tests passed (22 service tests, 6 guard tests). Strict tsc over the new folder: no error of its own.

## 3. What was NOT tested

Real vitest, lint, knip. The SQL of `repo.ts` against migration 49 (never run). Nothing from phases 39 to 117 has run in CI or on a database.

## 4. Problems still open

- Events `delivery.*` have no handler yet; phase 118 must add them before anything calls this service.
- Phase 118: routes, order to `fulfilling` and `completed`, COD payment confirmed after settlement, what a failed delivery does to the order.
- Owner questions: proof of delivery, how many failed attempts are allowed.
- Run CI once: migrations 39 to 49 are still untested.
