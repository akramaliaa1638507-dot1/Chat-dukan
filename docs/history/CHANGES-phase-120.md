# Phase 120 (old name 39, part 4): delivery screens

Date: 2026-12-12. Owner wrote: "Next", then approved the mockup. Frontend and shared code only. No migration, no backend change. Old phase 39 is now finished in code (phases 115 to 120).

## 1. What was built

- `shared/src/deliveries/view.ts`: `deliveryActions` (the buttons come from the server's own rules), `parseCashText`, `cashGap`.
- Shared: 10 delivery endpoints, `hooks/use-deliveries.ts`, menu entry `deliveries`, English and Urdu texts (same 939 keys), 20 error texts.
- Web: `frontend/app/deliveries-panel.tsx`, `dashboard/deliveries/page.tsx`.
- Phone: `mobile/src/components/deliveries-panel.tsx`, registered in `mobile-shell.tsx`.
- One screen for both roles. Rider: own deliveries, big one-step buttons. Merchant: also open, assign, cancel, goods back, settle, history.
- Docs: docs/02 section 80, docs/06 row 120, brief item 441.

## 2. What was tested

Plain stand-in (not vitest, zod 3): view tests 12, screens guard 14, nav and RTL and i18n guards 136, all earlier delivery suites pass. The stand-in found 2 real bugs in the first draft (button order, a cash button for courier deliveries); fixed. Strict tsc on `view.ts` and `api.ts` is clean.

## 3. What was NOT tested

The two screens, the hooks and the endpoints were never compiled or rendered (no react, next, react-native here). No screenshot, no device, Urdu layout not seen. Real vitest, lint, knip. Nothing from phases 39 to 120 ran in CI or on a database.

## 4. Problems still open

- The merchant pastes a rider id and an order id: there is no riders list and no orders screen yet.
- A role with only `delivery.assign` does not see the menu entry (it needs `delivery.read`).
- Cash shortage: only shown, no decision button. Owner decides what to do.
- Gap: a wallet payment confirmed after delivery writes no event, so the order stays `fulfilling`.
- Owner questions: proof of delivery, how many failed attempts are allowed.
- Run CI once: migrations 39 to 49 are still untested.
