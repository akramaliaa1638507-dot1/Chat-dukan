# Phase 33A-3c-1: start, prepare, check and finish of a customer chat run, written, partly run in a stand-in

Sixth step of phase 33A. 33A-3c was split by Claude (brief item 373): 33A-3c-1 this step, 33A-3c-2 forged scope and guards. Report of 33A-3b-2: `docs/history/CHANGES-phase-33a-3b-2.md`.

## What changed
- `backend/src/modules/ai/runtime/start-run.ts`: `startAgentRun`, the only place that creates a run (row and `agent.run` event in one transaction; `created`, `existing`, `busy`).
- `runtime/customer-prepare.ts`: `prepare` of a customer chat run (rules and the customer's text, customer principal). `runtime/customer-finish.ts`: `onFinished` (stored reply, or fixed text, hand-over and notification; WhatsApp send event; same reply key as the 28B-2 pipeline).
- `runtime/verify-final.ts`: our check of a final answer (facts are only `system` and `tool` lines). New end reason `unsafe_final`.
- `runtime/handler.ts`: `verifyFinal` before closing; `onFinished` gets the job context. `run-store.ts`: `RunRow.triggerRef`. `gateway-model.ts`: `conversationIdOf`. `pg.ts`, `index.ts`, `worker.ts`: wiring (`customerChat`). `reply/verify.ts`: four patterns exported.
- Tests: new `verify-final.test.ts`, `start-run.test.ts`, `customer-prepare.test.ts`, `customer-finish.test.ts`, `customer.guard.test.ts`; changed `handler.test.ts`, `handler.guard.test.ts`, `run-store.test.ts`.
- docs/05 section 7.1e, docs/06 row 33A-3c-1, PROJECT-BRIEF.md (items 373 to 375).

## Not changed
No migration, route or screen. Nothing calls `startAgentRun`, so no run starts and the existing reply pipeline still answers every customer message. No tool is registered.

## Behaviour to know
A run that ends in any way but a checked answer gives the customer the fixed text and hands the chat to a person. Media messages, earlier messages and merchant runs are not prepared yet (33A-3c-2).

## Checked / not run
31 new tests passed in plain node (same stand-in as 33A-3b-2). The wider run passed 862 and failed the same 13 as before. NOT run: real vitest, typecheck, lint, knip, any SQL, the worker start.
