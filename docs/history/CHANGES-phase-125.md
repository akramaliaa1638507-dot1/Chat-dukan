# Phase 125 (old name 39A, part 4b): assistant set-up routes and the missing isolation route rows

Date: 2026-12-15. Owner wrote: "Next". No migration. No screen.

## 1. What was built

- Routes `/v1/shops/:shopId/ai/assistant-setup` (`GET /`, `PUT /agent`, `PUT /tools/:toolKey`), all `ai.manage`. Found while reading: nothing in the code created or switched on the merchant assistant of a shop, so a grants route alone was not enough; the set-up now covers both (create, switch on or off, autonomy level 0 or 1, grant or remove a tool). Its own path, because `/ai/assistant` is the chat thread router.
- Contract `shared/src/ai-setup/api.ts` (strict) with the hand written tool catalog (7 tools) and its test; `modules/ai/setup/` (repo, service, index, fake repo, service test, `catalog.test.ts`); route `ai-assistant-setup.ts` with route and guard tests; wired in `app.ts` and `server.ts`.
- Isolation registry: the 31 routes of `orders.ts`, `payments.ts`, `refunds.ts`, `returns.ts` and `admin-company-ai.ts` that were never listed (found in phase 123) are now rows, the five mounts are in `ALLOWED_MOUNTS`, plus three rows and the mount of the new routes.
- Docs: docs/02 section 85, docs/06 row 125, brief item 446.

## 2. What was tested

Plain stand-in (not vitest, zod 3): contract 4, service 9, guard 8 pass; with phase 124 together 31 contract and service tests pass. Strict typecheck with the real compiler options: no error in the new files. The same run confirms the old error: `shared/src/index.ts` TS2308 on `DELIVERY_STATUSES` and `DeliveryStatus` (phase 115, still not fixed, waiting for your answer).

## 3. What was NOT tested

Real vitest, lint, knip. `catalog.test.ts` (loads the tool files, needs `pg`), the route test (needs express, supertest, jose), the route file, `app.ts`, `server.ts` and the registry edits were not compiled together. The isolation guard and http tests were not run (31 plus 3 rows added by a script from the route files). No database, no assistant run.

## 4. Problems still open

- Decisions to confirm: autonomy level 2 and 3 cannot be set yet; a tool grant has no limits; the first `PUT /agent` creates the assistant row.
- `customer_chat` agent row and its tools have no set-up route (the owner task of item 300 stays).
- `DELIVERY_STATUSES` and `DeliveryStatus` clash in `shared/src/index.ts` (waiting for your answer).
- No screen yet: recommendations (126, 127) and the assistant set-up screen (planned with them).
- Run CI once: migrations 39 to 52 are still untested.

Phase 125 complete. Write next for phase 126 (screens, mockup first).
