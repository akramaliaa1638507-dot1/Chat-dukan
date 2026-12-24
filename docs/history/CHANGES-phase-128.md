# Phase 128: the Refunds screen on the web

Date: 2026-12-15. Owner wrote "Next"; the mockup and the plan (127 list, 128 web screen, 129 phone screens) were approved before. No server change, no migration.

## 1. What was built

- Web screen "Refunds" (`frontend/app/refunds-panel.tsx`, page `dashboard/refunds/page.tsx`, menu entry `refunds`, web only, needs `payments.read`): four filters (waiting, approved, done, rejected or failed), cards with order code, amount, reason, who opened it, status; buttons Approve, Reject, Money returned, Could not refund. The buttons come from the refund state machine (`refundActions`) and need `refunds.approve`; reject and fail need a reason; every move carries the card's version; "Money returned" only records that the money was returned outside ChatDukan.
- Shared: `refunds/view.ts` + test, `refunds/screens.guard.test.ts`, five client functions, five hooks, nav entry + test, English and Urdu texts with equal keys, two new error texts.
- Docs: docs/02 section 87, docs/06 row 128, brief item 449.

## 2. What was tested

Plain stand-in (zod 4, not vitest): 189 shared tests pass (the new view and guard tests, the refund states and contract tests, the list query test, the advice and set-up tests, i18n, nav, RTL guard over every screen). Strict typecheck of the shared package: no error in the new files (only the missing node types of this sandbox).

## 3. What was NOT tested

The panel, the page and the hooks were never compiled or rendered (no React, Next or react-query here). Real vitest, lint, knip, playwright. Nothing was clicked, and no database was involved.

## 4. Problems still open

- Order shown by a short code (no order screen, the API sends no number).
- Newest 50 only per filter (no paging).
- A gateway refund (no gateway adapter exists yet) can only be failed by the merchant.
- Two people working on one refund: the second gets the server's "changed by someone else" message; the screen does not reload by itself until Refresh or the next move.
- Phone screens: phase 129 (refund advice, assistant set-up, refunds). The `customer_chat` agent row and its tools still have no set-up (item 300).
- Run CI once: migrations 39 to 52 are still untested.

Phase 128 complete. Write next for phase 129 (the same three screens on the phone; a short phone mockup first only if something differs).
