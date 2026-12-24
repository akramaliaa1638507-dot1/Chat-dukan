# Phase 101 (old name 35 part 2): the acceptance of an order; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Report of phase 100: `docs/history/`.

## 1. What was built
- `backend/src/modules/orders/acceptance.ts` with three actions, each in ONE transaction:
  - confirm (the customer says yes): auto mode within the limit holds the stock for 24 hours and accepts; otherwise the order goes to the merchant and holds nothing;
  - approve (the merchant): holds the stock and accepts;
  - cancel (with a reason): gives held stock back and cancels.
- Each action re-checks the prices (a changed price stops it with `price_changed`), asks the stock module, changes the status (the trigger checks again), writes an outbox event and an audit row. If anything fails, nothing stays, stock included.
- Not enough stock: `out_of_stock` with every short line.
- No migration, no route. Brief item 422.

## 2. Tested
Nothing ran (no packages in the sandbox). Tests written: acceptance 16, guard 9.

## 3. NOT tested
Everything: vitest, typecheck, lint, knip, any database.

## 4. Open
1. IMPORTANT: no handler consumes the new events (`order.accepted`, `order.awaiting_approval`, `order.cancelled`). The queue retries and then dead-letters them. Do you want me to register an explicit "do nothing for now" handler in the worker? Until then every order action leaves a dead event.
2. The automatic cancel when a stock hold runs out is not built (needs a sweep).
3. The hold time is a fixed 24 hours (not a shop setting yet).
4. Migrations 39 to 45 and all tests have still never been run.

## 5. Next
Phase 102: the order routes, shared answer schemas and wiring.
