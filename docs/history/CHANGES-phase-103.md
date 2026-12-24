# Phase 103 (old name 36 part 1): the payment state machine and the proof checks as pure code; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Old phase 36 (payments) was split in three: 103 (this), 104 tables and trigger, 105 manual review service and routes. Later numbers moved forward by 2. Report of phase 102: `docs/history/`.

## 1. What was built
- `shared/src/payments/states.ts`: 8 payment statuses, 4 verification levels, 3 methods (cash on delivery, payment link, manual wallet), 15 allowed moves with who may do each.
- Rules: only the merchant and the system change a payment (never the AI or the customer). A manual payment cannot be confirmed straight from pending: it goes to review, and only the merchant (or a real bank or provider signal) confirms it. Cash is confirmed only when delivered AND cash recorded. A link payment is confirmed only by the system after our own check with the provider. Confirmed always means a proof level.
- `shared/src/payments/checks.ts`: the layered checks of a manual proof (amount exact, currency, transaction id not used before anywhere in the shop, time window, known sender, reading confidence) and the refund arithmetic (refunds never exceed the payment).
- A failed check does not reject and does not confirm: the proof still goes to the merchant, flagged.
- The move table is now written in docs/02 section 9 and a contract test keeps code and document equal. No database, no route. Brief item 424.

## 2. Tested
Nothing ran (no packages in the sandbox). Tests written: states 17, checks 10, contract 3.

## 3. NOT tested
vitest, typecheck, lint.

## 4. Open
1. PLEASE READ the move table of docs/02 section 9. The document gave only flows; I derived the list of moves from them.
2. Migrations 39 to 45 and all tests since 33D have still never been run.

## 5. Next
Phase 104: the payment tables, the transition trigger, the privacy handling of payments and proofs.
