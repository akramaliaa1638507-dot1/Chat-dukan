# Phase 129: the phone screens for refund advice, assistant set-up and refunds

Date: 2026-12-15. Owner wrote "Next". The mockups approved earlier were drawn at phone width, so no new mockup was needed. No server change, no migration.

## 1. What was built

- Three phone components in `mobile/src/components/`: `refund-advice-panel.tsx`, `assistant-setup-panel.tsx`, `refunds-panel.tsx`. Same rules, shared helpers, hooks and texts as the web screens (phases 126 and 128): the buttons come from the shared rules and the permissions, every move carries the card's version, one key per advice card, a reason is needed to reject or fail, "Money returned" only records.
- `mobile-shell.tsx`: the two new menu places and the set-up block at the top of the assistant screen. `shared/src/navigation/nav.ts`: `refund_advice` and `refunds` are now `["web", "mobile"]`; nav test updated.
- The two screens guard tests (`ai-recommendations/screens.guard.test.ts`, `refunds/screens.guard.test.ts`) now check the phone panels too (translation keys in both languages, no network, versions, permissions, shell wiring).
- Docs: docs/02 section 88, docs/06 row 129, brief item 450.

## 2. What was tested

Plain stand-in (zod 4, not vitest): 211 shared tests pass (the guards now over web and phone panels, RTL guard over the phone files, i18n, nav, contracts, refund rules), and the 114 older guard tests that read the mobile shell (inbox, assistant, proposals, memory, limits, deliveries, realtime, WhatsApp, nav guard) pass with the new shell.

## 3. What was NOT tested

The three phone panels and the shell were never compiled, built with Expo or run on a device (no React Native types or device here). Real vitest, lint, knip. Nothing was tapped.

## 4. Problems still open

- Same as the web: order shown by a short code, newest 50 per filter, no paging.
- Phone check boxes use the older `Check` of `ui.tsx`, which has no disabled look; before the assistant is saved a tap does nothing.
- The `customer_chat` agent row and its tools still have no set-up (item 300).
- Run CI once: migrations 39 to 52 are still untested.

Phase 129 complete. The refund and assistant work of old phase 39A is finished. Next choice: the owner questions (proof of delivery, failed attempts, cash shortage, late wallet payment, riders and orders lists), the `customer_chat` set-up, or orders and payments screens.
