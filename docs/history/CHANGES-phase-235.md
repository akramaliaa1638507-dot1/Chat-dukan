# Phase 235: payment link and prices

## Built
- Migration 90, modules/billing/checkout.ts, Paddle API calls, shop routes offers/checkout/manage, admin routes prices, tests.

## Tested
- Syntax check of the changed files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migration 90, a Paddle sandbox, CI.

## Open problems
1. No buttons yet (236). The payment link only works when the default payment page loads Paddle.js.
2. Two checkouts opened before the first event arrives could both be paid.
3. The shop does not see the price before the Paddle page: we store no amounts.
4. No plan change inside the app: Paddle's pages cover card and cancel only.
