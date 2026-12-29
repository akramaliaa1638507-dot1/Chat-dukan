# Phase 265: warn when customer replies have no AI budget

No migration.

## 1. Built
- The gateway refuses every call of a shop without a budget, so the phase 264 switch alone gave only fixed texts.
- `GET` and `PUT /ai/customer-chat` now also answer `budget_set`. The web and phone cards show a warning (English, Urdu) when it is false.
- No budget is created automatically: the amount is the shop's money decision.

## 2. Tested
Offline `tsc` with stand-in libraries: no new message except the missing `express` package in the route.

## 3. NOT tested
The unit tests, SQL, real routes, build, a device, CI.

## 4. Open problems
1. The warning covers the budget only. A used-up or too-low budget, missing model, route, price or prompt rows, and the provider key are not shown.
