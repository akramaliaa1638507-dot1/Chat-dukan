# Phase 113 (old name 38, part 4): return service

Date: 2026-12-11. Owner wrote: "Next". One small migration (48).

## 1. What was built

- `supabase/migrations/20261211120000_return_window.sql`: `shop_settings.return_window_days` (0 to 90, default 7, 0 = no returns).
- `backend/src/modules/returns/`: schemas, repo, service, tests.
  - `open`: merchant, system or AI. The order must be completed and inside the window. The lines must belong to the order, and no line comes back more often than ordered. One open return per order.
  - `approve`, `reject` (reason), `receive`, `close` (outcome): merchant only. `close` with `item_never_sent` is also open to the system.
  - `closeStale`: the system closes approved returns whose item did not come in 30 days.
  - Reads: one return, returns of an order.
- Closing a return moves no money and no stock. The merchant opens a refund on its own and adjusts stock by hand.
- Docs 01, 02 (section 75.4), 06, brief item 434, `knip.json`.

## 2. What was tested

Plain stand-in for vitest (not the real vitest): 24 of 24. The module typecheck had no error except the zod types, which could not be resolved here.

## 3. What was NOT tested

Real vitest, lint, knip, migration 48, any SQL on PostgreSQL.

## 4. Problems still open

- The settings screen and route do not know the return window yet. Until then the default 7 days applies. Should phase 114 add it?
- 30 days for a return item to arrive is a proposal.
- Nothing schedules `closeStale` yet.
- Nothing opens a refund request when a paid order is cancelled (asked in phase 112).
