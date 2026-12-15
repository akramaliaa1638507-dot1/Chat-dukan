# Phase 124 (old name 39A, part 4a): refund recommendation routes and the two human moves (migration 52)

Date: 2026-12-15. Owner wrote: "Check project brief and start next phase 124". Old phase 39A part 4 did not fit one reply and became FOUR phases (announced before building): 124 recommendation routes (this), 125 the grants route for the assistant's tools plus the missing isolation route rows, 126 the screens on the web, 127 the screens on the phone. Every later number moved forward by 3. The screens get a mockup first.

## 1. What was built

- Migration 52 `supabase/migrations/20261215120000_ai_recommendation_decisions.sql`: columns `decided_by`, `decided_at`, `status_reason`; trigger `ai_recommendations_update_guard` (only a person with `refunds.approve`, only open to dismissed or converted, every column the AI or the database wrote is frozen, a converted one must point at a merchant refund of the same payment, version +1, time set by the database); API right to update four columns only; row policy for the decision.
- `supabase/tests/ai_recommendation_decisions.sql` (in `run-all.sh`); one line of `ai_recommendations.sql` changed (the update test now uses a closed column, because the API may now update the decision columns).
- Contract `shared/src/ai-recommendations/api.ts` (strict) and its test.
- Module `backend/src/modules/ai/recommendations/` (repo, service, index, fake repo, service test): list, get, dismiss, convert. Convert opens the refund REQUEST through the existing refund service in the person's name, then marks the recommendation converted. Nothing approves or completes a refund; no AI path.
- Routes `backend/src/routes/ai-recommendations.ts` (four routes; reading `payments.read`, deciding `refunds.approve`), wired in `app.ts` and `server.ts`, four rows and the mount in the isolation registry, `ai-recommendations.test.ts`, `ai-recommendations.guard.test.ts`.
- Docs: docs/01 table line, docs/02 section 84, docs/06 row 124, brief item 445.

## 2. What was tested

Plain stand-in (not vitest, zod 3): 4 contract tests, 14 service tests, 12 guard tests (route, service, storage, migration text) pass. Strict typecheck of the contract and the module: no error in the new files.

## 3. What was NOT tested

Migration 52 and its SQL test never ran on a database. Real vitest, lint, knip. The route test (needs express, supertest, jose) and the route file, `app.ts`, `server.ts` edits were not compiled. The isolation guard tests were not run (new rows added by hand). No real conversion.

## 4. Problems still open

- FOUND, NOT FIXED (existed before, phase 115): `shared/src/index.ts` exports `DELIVERY_STATUSES` and `DeliveryStatus` twice (message statuses in `schemas/conversations.ts`, courier statuses in `deliveries/states.ts`). TypeScript refuses this (TS2308), so typecheck will fail, and an importer may get the wrong list. The fix needs one of the two renamed (touches the inbox and the delivery code); I did not do it without your word.
- Still missing from before: the isolation route rows of `orders.ts`, `payments.ts`, `refunds.ts`, `returns.ts`, `admin-company-ai.ts` (phase 125). Nobody can grant the tools to an assistant yet (phase 125). Nobody sees recommendations on a screen yet (126, 127).
- A conversion is two transactions: if somebody else decides the recommendation between them, the refund request stays and the call is a 409 (the request is visible in the refund queue and can be rejected).
- No job expires old open recommendations (the state `expired` exists but nothing sets it).
- Owner questions (still): proof of delivery, failed attempts limit, cash shortage, late wallet payment, riders and orders lists.
- Run CI once: migrations 39 to 52 are still untested.

Phase 124 complete. Write next for phase 125.
