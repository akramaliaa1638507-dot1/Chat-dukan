# Phase 104 (old name 36 part 2): the payment tables and the payment trigger; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Brief item 425.

## 1. What was built
- Migration 46: `payments` and `payment_events`. The trigger repeats the 14 moves of phase 103. Only the system or a signed-in member change a payment; the AI never does. A payment is `confirmed` only with a proof level. Refund moves are refused for now.
- One live payment per order. A payment opens only for an accepted order, for its full total.
- History is written only by a trigger. No one can delete a payment.
- Privacy: payments kept 7 years, exported with the customer's data (new `payments` handler). Nothing blanked: a payment holds no name or address.
- SQL test `payments.sql`, guard test, handler test, data map, isolation lists, docs/01, docs/02, docs/06.
- One tiny edit in phase 103 code: `PROOF_FLAGS` list in `checks.ts`.

## 2. Tested
Only a plain node script (trigger moves, lists, grants, policy count match the code). Nothing else ran.

## 3. NOT tested
Migration 46, the SQL tests, vitest, typecheck, lint, knip.

## 4. Open (your decisions)
1. Proof picture: keep it 7 years with the payment, or let the 90 day media rule delete it? (item 425 f)
2. Advance payment of only part of an order is not supported yet.
3. Overdue: the first real run of migrations 39 to 46, all SQL tests, vitest, typecheck. Errors will appear; send them.

## 5. Next
Phase 105: manual review service, proof checks wired to the AI extraction, payment routes.
