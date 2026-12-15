# Phase 102 (old name 35 part 3): the order routes; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Report of phase 101: `docs/history/`. Old phase 35 (order creation) is now complete in code.

## 1. What was built
- Five order routes for the merchant at `/v1/shops/:shopId/orders`: create a draft, read, send to the customer, approve, cancel. Each needs its own permission (`orders.create`, `orders.read`, `orders.approve`, `orders.cancel`).
- Requests are strict: a price, total, status, person or shop in a request is refused.
- Services wired in `app.ts` and `server.ts` (503 until the database is set).
- Your open question of phase 101: I took my own suggestion (yes). The order events (`order.accepted`, `order.awaiting_approval`, `order.cancelled`) now have a do-nothing handler in the worker, so they complete instead of dying.
- Not routes: the customer's own confirmation (it must come from WhatsApp or web chat through the worker, later), and a list of orders (later, with the screens). Brief item 423.

## 2. Tested
Nothing ran (no packages in the sandbox). Tests written: routes 12, guard 6, events 4.

## 3. NOT tested
Everything: vitest, typecheck, lint, knip, any database.

## 4. Open
1. Migrations 39 to 45 and all tests of old 33D, 34 and 35 have still never been run. The first real run is now very overdue.
2. No list of orders yet, no customer confirmation path, no AI order tool.

## 5. Next
Phase 103 (old 36): payment states, manual review, layered screenshot checks.
