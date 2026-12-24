# Phase 100 (old name 35 part 1): order pricing, the draft and sending it to the customer; written, NOT run

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Old phase 35 (order creation) was split into three: 100 (this), 101 acceptance, 102 routes. Later numbers moved forward by 2. Report of phase 99: `docs/history/`.

## 1. What was built
- `shared/src/orders/pricing.ts`: prices an order from the catalog only; refuses empty orders, bad quantities (minimum and step of the variant), duplicates, unknown or archived items, discounts above the subtotal, too large amounts; says where a confirmation will go (accepted or merchant approval) from the shop mode and limit.
- `backend/src/modules/orders/`: `createDraft` (same key gives the same order, address and customer copied, audited), `get`, `submitForConfirmation` (re-reads prices, tells you if a price changed, moves the draft to awaiting confirmation).
- A request can never carry a price, total, status or person.
- No migration, no route, no stock, no outbox yet. Brief item 421.

## 2. Tested
Nothing ran (no packages in the sandbox). Tests written: pricing 13, service 15, repo 8, guard 7.

## 3. NOT tested
Everything: vitest, typecheck, lint, knip, any database.

## 4. Open
1. Quantities are whole numbers only for now (the order line column is an integer). Tell me if you sell by fractions (for example 0.5 kg).
2. Delivery fee and discount are typed by the merchant; there is no delivery quote or tax yet.
3. The big first real run (migrations 39 to 45, SQL tests, vitest, typecheck) is still not done.

## 5. Next
Phase 101: the acceptance transaction: customer confirms, auto or approval, stock reserved, events and outbox in one transaction, merchant approval, cancel.
