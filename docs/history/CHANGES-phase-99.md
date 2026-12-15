# Phase 99 (old name 34 part 2): the order tables and the state machine trigger; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Report of phase 98: `docs/history/`. Old phase 34 is now complete in code.

## 1. What was built
- Your decision (delegated): an order waiting for the customer's confirmation CAN be cancelled (customer declines or never answers). Added to code, docs and trigger.
- Migration 45: `orders`, `order_items`, `order_events`; the trigger with all the rules (only the listed moves, finished orders closed, the AI never changes a status, cancel needs a reason, approval needs `orders.approve` and is recorded by the trigger, figures frozen after the draft, version +1).
- History written only by a trigger. No one can delete an order.
- Erasure: the customer's snapshot and address are blanked, amounts and items stay (7 years). New `orders` privacy handler.
- Registered in the isolation registry and the data map. Tests: SQL `orders.sql`, guard 10, handler 3, state tests updated.
- Brief item 420; docs/01, docs/02, docs/06.

## 2. Tested
Nothing ran (no packages, no database in the sandbox).

## 3. NOT tested
Everything: migration 45, SQL tests, vitest, typecheck, lint, knip.

## 4. Open
1. The big first real run is more overdue now: migrations 39 to 45, all SQL tests, vitest, typecheck. Errors will appear; send them.
2. Your tasks from earlier phases (admin row, report setup).
3. Likely first failures: item 420.

## 5. Next
Phase 100 (old 35): the order creation transaction with outbox, auto and approval modes, value limit.
