# Phase 126 (old name 39A, part 4c): web screens for refund advice and assistant set-up, and the name clash fix

Date: 2026-12-15. Owner wrote: "Mockup manzoor ha" and "Delivery status theek krna ki ijazat ha yes". The mockup was shown first and approved. No server change, no migration.

## 1. What was built

- Name clash fixed (found in phase 124): `shared/src/schemas/conversations.ts` now exports `MESSAGE_DELIVERY_STATUSES` and `MessageDeliveryStatus`; `DELIVERY_STATUSES` and `DeliveryStatus` mean the courier statuses only. One backend import changed (`modules/conversations/repo.ts`). The real compiler no longer reports TS2308 for `shared/src/index.ts`.
- Web screen "Refund advice" (`frontend/app/refund-advice-panel.tsx`, page `dashboard/refund-advice/page.tsx`, menu entry `refund_advice`, web only).
- Web section "Assistant set-up" (`frontend/app/assistant-setup-panel.tsx`, shown at the top of the assistant page).
- Shared: `ai-recommendations/view.ts` + test, `screens.guard.test.ts`, six hooks, six client functions, nav entry and its test, English and Urdu texts (same keys), 14 error texts.
- Docs: docs/02 section 86, docs/06 row 126, brief item 447.

## 2. What was tested

Plain stand-in (not vitest, zod 3): the new view tests, the screens guard test (translation keys in both languages, no network in the panels, versions and keys in decisions, permissions, reach), the i18n and nav tests, the contract tests of phases 124 and 125: 46 pass. The RTL guard over all web and phone screens: 91 pass. Strict typecheck of the shared package: no error in the new files.

## 3. What was NOT tested

The two panels, the page and the assistant page were never compiled or rendered (no React or Next types or browser here). Real vitest, lint, knip, playwright. The hooks were not compiled (no react-query here). Nothing was clicked.

## 4. Problems still open

- A refund REQUEST made from the advice cannot be approved on any screen yet: there is no refund or payments screen (menu items `orders` and `payments` are not built). The owner must approve through the API until one exists. This is the next real gap.
- The advice shows a short order code, not the order number (the API sends no number; no order screen).
- The set-up section lives on the assistant page, which needs `ai.use`; a person with `ai.manage` but not `ai.use` cannot reach it (owners have both).
- Status and level need the Save button; a tool checkbox saves at once (mockup showed toggles only).
- The refund error `idempotency_conflict` has a delivery-worded text in the error list; the advice card shows its own text for it.
- Phone screens: phase 127. The `customer_chat` agent row and its tools still have no set-up (item 300).
- Run CI once: migrations 39 to 52 are still untested.

Phase 126 complete. Write next for phase 127 (the same two screens on the phone; show a short phone mockup first only if something differs).
