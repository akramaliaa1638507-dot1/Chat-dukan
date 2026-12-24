# Phase 118 (old name 39, part 3b): delivery routes

Date: 2026-12-12. Owner wrote: "Next". Backend and shared contract only. No migration, no screen.

Split announced before building (rule 2): the reaction of the order and the payment did not fit with the routes. Old phase 39 is now six phases: 117 service, 118 routes (this), 119 reaction, 120 screens. Later numbers moved forward by 1 more.

## 1. What was built

- `shared/src/deliveries/api.ts`: strict snake case contract (requests, responses).
- `backend/src/routes/deliveries.ts`: 13 routes under `/v1/shops/:shopId/deliveries`. Reads need `delivery.read` or `delivery.assign`. Rider steps need `delivery.update` or `delivery.assign`. Open, history, assign, return, cancel, settle need `delivery.assign`.
- `backend/src/modules/deliveries/events.ts`: acknowledge handlers for the six `delivery.*` events, so they do not retry and die.
- Wiring: `app.ts`, `server.ts` (a courier key is accepted only if its adapter is registered; none is yet), `worker.ts`.
- Docs: docs/02 section 78, docs/06 row 118, brief item 439.

## 2. What was tested

Plain stand-in (not vitest, zod 3): 40 tests passed: 28 service and service guard, 12 route guard and events. New folders typechecked with no error of their own.

## 3. What was NOT tested

`routes/deliveries.test.ts` (written, never run). The routes file, `app.ts`, `server.ts`, `worker.ts` were not typechecked (express and pino missing here). Real vitest, lint, knip. The SQL of phase 117. Nothing from phases 39 to 118 ran in CI or on a database.

## 4. Problems still open

- Phase 119: replace the acknowledge handlers; order to `fulfilling` and `completed`; confirm the COD payment after `delivery.cod_settled`; what a failed or returned delivery does to the order.
- Owner questions: proof of delivery, how many failed attempts are allowed.
- Run CI once: migrations 39 to 49 are still untested.
