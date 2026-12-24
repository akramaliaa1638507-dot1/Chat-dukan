# Phase 33C-3a: decision service and API for action proposals; written, partly run in a stand-in, NOT run on a database

Third part of phase 33C. The brief's step 33C-3 did not fit one reply, so it is split (announced before starting): 33C-3a (this step) the service and API that record a person's decision, 33C-3b the worker that runs an approved proposal once, the expiry job and realtime. Reports of earlier steps: `docs/history/`. Step list: 33C-1 done, 33C-2 done, 33C-3a done, 33C-3b pending, 33C-4 web inbox pending, 33C-5 phone inbox pending.

## 1. What was built
- Routes under `/v1/shops/:shopId/ai/proposals` (`backend/src/routes/ai-proposals.ts`): `GET /` (optional `?status=`), `GET /:proposalId` (`ai.use`); `POST /:proposalId/approve`, `/reject`, `/cancel` (`ai.approve`, empty strict body).
- `modules/ai/proposals/api-service.ts`: one shop transaction per call; row read `for update`; checks state and expiry; to approve, the person must also hold the tool's own `requiredPermission` and the tool must still be registered and sensitive; audit row (`ai.proposal.approve|reject|cancel`: tool key and states, never the input). Database refusals CD052 to CD055 mapped to clear codes.
- `modules/ai/proposals/api-repo.ts`: list, get (optionally locked), decide (`where status = 'proposed'`, writes only status, person, time).
- `shared/src/schemas/ai-proposals.ts`: item, list, query and decision schemas (exported from shared).
- Wiring: `app.ts`, `server.ts` (real `toolRegistry`), `isolation/registry.ts` (5 routes, 1 mount).
- Tests: `proposals/api-service.test.ts` (13), `proposals/api.guard.test.ts` (6), `routes/ai-proposals.test.ts` (8, needs supertest), `test-support/fake-proposals.ts`.
- Docs: docs/05 section 7.2b, docs/02 AI proposals row, brief (0A, tables, items 401 and 402, log).

## 2. Tested
In the plain node stand-in: `api-service.test.ts` 13, `api.guard.test.ts` 6, `isolation.guard.test.ts` 14 (it caught two mistakes of mine: a missing allowed mount, and routes the scanner could not read; both fixed).

## 3. NOT tested
`routes/ai-proposals.test.ts` (jose and supertest are not in the sandbox), real vitest, typecheck, lint, knip, the SQL of `api-repo.ts` (`for update`, the update, `jsonb_array_length`), migration 36 itself, the isolation HTTP suite (no proposals case was added there), a real sensitive tool.

## 4. Open
- 33C-3b: nothing runs an approved proposal yet, so `approved` is a waiting state; nothing expires a proposal that was never decided (it shows `expired: true` and cannot be decided); realtime event for the inbox.
- The isolation HTTP suite and `supabase/tests` have no proposals case for the API (only the route test with fakes).
- An approver's permissions come from the membership read at the start of the request (as everywhere); the trigger re-checks `ai.approve`, the tool permission is checked only there.
