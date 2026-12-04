# Phase 33B-2: assistant threads API, the job that starts a merchant run, shop context; written, SQL never run

Second of three steps of phase 33B (brief items 379 and 382). Report of 33B-1: `docs/history/CHANGES-phase-33b-1.md`.

## 1. What was built
- API `/v1/shops/:shopId/ai/assistant` (docs/02 section 71): list, start, read, rename or archive, delete a thread; list and send messages. Every route needs `ai.use`. A thread is private to its owner (another member gets 404). Send is idempotent (`idempotency_key`). New rate limit `aiAssistant` (30 a minute per person).
- `modules/ai/assistant/`: `events.ts` (event `ai.assistant_message`, ids only), `repo.ts`, `service.ts` (message and event in one transaction), `start.ts` (the job: one stored user message becomes one `merchant_message` run, principal = owner of the thread).
- `modules/ai/context/shop-context.ts`: shop context for the run (one backend line, sections by the permissions of the person now, counts only, no ids or customer data, shop name as untrusted). `merchant-prepare.ts` and `pg.ts` take it as an optional dependency.
- Migration 34 `20261201120000_ai_shop_context.sql`: `private.ai_shop_profile()` (no argument, shop of the transaction, `app_worker` only).
- Shared: `schemas/ai-assistant.ts`. Registries: `isolation/registry.ts`. Wiring: `app.ts`, `server.ts`, `worker.ts`.
- Docs: docs/01, docs/02 section 71, docs/05 section 7.1h, docs/06 row, PROJECT-BRIEF.md (items 382 to 385).

## 2. What was tested (plain node stand-in only)
New and changed tests passed: schema 4, service 9, start job 6, assistant guard 7, shop context 8, prepare with context 3, plus `merchant.test.ts` 11, isolation guard 14, data map guard 11, ci guard 15, jobs guard 8 and the two changed guard tests. Over `modules/ai`, `jobs` and `isolation` the same 34 test files fail before and after (stand-in gaps), so nothing fails because of this step.

## 3. NOT tested
Real vitest, the route test and `isolation.http.test.ts` (need supertest and jose), a real typecheck, lint, knip, any SQL (migration 34, `ai_shop_context.sql`, the repo statements), the worker start.

## 4. Problems still open
- No stale check: messages sent quickly into one thread can be answered in another order.
- The assistant has no tool; the context has no orders, payments or delivery (no tables).
- `isolation.http.test.ts`: the GET routes of `ai/prompts` and `ai/limits` probably answer 503 there (older, not verified).
- The step was not announced as two replies before starting (rule 6).
- Shared endpoints, hooks and screens: 33B-3.
