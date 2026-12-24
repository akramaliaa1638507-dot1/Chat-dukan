# Phase 105 (old name 36 part 3a): the payment service; written, tested in a plain harness, NOT run with vitest

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Brief item 426. Old phase 36 is now four phases; routes are phase 106, later numbers moved forward by 1.

## 1. What was built
- `backend/src/modules/payments/`: open a payment, record and check a customer's proof (fields, or a stored picture reading), merchant review (confirm or reject), cancel, expire (one shop per call), get, list.
- A proof is checked with the layered checks of phase 103 and moves a manual payment to `awaiting_review`. It never confirms. Only the merchant confirms, and a flagged proof needs the merchant to say they saw the warnings.
- The time on a receipt is read in the shop's time zone. A transaction id must look like a real id (with a digit), else it counts as missing.
- Cash on delivery and link payments are not confirmed here. Refunds are not here.
- Database refusals of migration 46 become clear answers.
- Fixed a wrong count in the phase 103 test (`order_cancelled` is used by two moves).

## 2. Tested
50 service, proof and guard tests, 13 migration guard tests, 4 handler tests and 31 phase 103 tests passed in a plain harness (not vitest). A strict typecheck of the module had no error.

## 3. NOT tested
vitest itself, migration 46 and the SQL tests, the real typecheck, lint, knip.

## 4. Open (your decisions)
1. Proof picture: keep 7 years with the payment, or let the 90 day media rule delete it? (item 425 f)
2. Part payment (advance) is still not supported.
3. First real run is overdue: migrations 39 to 46, all SQL tests, vitest, typecheck. Send the errors.

## 5. Next
Phase 106: payment routes, wiring, acknowledge handlers for payment events.
