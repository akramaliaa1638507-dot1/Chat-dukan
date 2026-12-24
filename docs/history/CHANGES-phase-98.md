# Phase 98 (old name 34 part 1): the order state machine as pure code; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Old phase 34 was split: 98 = the rules (this), 99 = the database. Later numbers moved forward by 1. Report of phase 97: `docs/history/`.

## 1. What was built
- `shared/src/orders/states.ts`: the 8 statuses, the 13 allowed moves with who may do each, `allowedNext`, `checkTransition`, `invalidTransitionBody` (the 409 answer).
- Rules: only the system creates `awaiting_confirmation`, `fulfilling`, `completed`; only the merchant approves; the AI only starts a draft; auto accept only in auto mode within the limit, otherwise the merchant decides (missing figures also go to the merchant); every cancel needs a reason.
- A contract test reads docs/02 and docs/01 and fails if the code and the documents disagree.
- No migration, no database, no route. Brief item 419.

## 2. Tested
Nothing ran (no packages in the sandbox). Tests written: states 18, contract 3.

## 3. NOT tested
vitest, typecheck, lint.

## 4. Open
1. YOUR ANSWER NEEDED: the document has no way to cancel an order that waits for the customer's confirmation. My proposal: add it (customer, merchant, system). Yes or no?
2. The big pending run (migrations 39 to 44, SQL tests, vitest, typecheck) is still not done.

## 5. Next
Phase 99: the order tables, the transition trigger, the privacy handler of orders.
