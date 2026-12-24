# Phase 33: AI limits, cost tracking, quotas (steps 33-1, 33-2 and 33-3)

Written without a runner, CI or database. Nothing was built or run. No real provider was called.

## Steps

| Step | What | Status |
|------|------|--------|
| 33-1 | Usage, budgets and the shop kill switch on the API: five routes, service, audit, shared schemas, registry, docs/02 section 49, tests | COMPLETE in code, not run |
| 33-2 | Cost estimate before a call, per-run limit, limits per conversation, per IP and per shop, automatic pause, purge of old `ai_runs` (backend) | PAUSED by the owner (item 280) |
| 33-3 | Screens on web and mobile: usage, budgets, shop kill switch | PAUSED by the owner (item 280) |

## Step 33-1

### 1. What 33-1 built
- `shared/src/schemas/ai-limits.ts`: strict request schemas (budget, kill switch, usage query) and answer schemas. Whole numbers only, `max_run_micros` not above `limit_micros`, only the two shop agent kinds, no shop id or user id in any body.
- `backend/src/modules/ai/limits/`: `repo.ts` (SQL, every statement names the shop), `service.ts` (one shop transaction per call, audit row in the same transaction: `ai.budget.set`, `ai.kill_switch.block`, `ai.kill_switch.release`), `index.ts`.
- `backend/src/routes/ai-limits.ts`: five routes under `/v1/shops/:shopId/ai/limits`, all `ai.manage`: `GET /usage`, `GET` and `PUT /budgets`, `GET` and `PUT /kill-switches`. Wired in `app.ts` and `server.ts`, listed in `isolation/registry.ts` (routes and allowed mount).
- No migration: migration 6 already gives `app_api` the grants and the human-only trigger accepts a user actor.
- Tests: `limits/service.test.ts`, `limits/limits.guard.test.ts`, `shared/src/schemas/ai-limits.test.ts`.
- Docs: `docs/02` section 49, `docs/06` row, brief items 277 to 279.
- The report of phase 25 moved to `docs/history/CHANGES-phase-25A.md`.

### 2. What was checked
Syntax only: every new and changed TypeScript file was transpiled without errors, and the regular expressions of the guard test were run against the real files in plain node (five routes, five `ai.manage`, two audit calls, no delete, no platform scope in the repo). Nothing else.

### 3. What was NOT checked
vitest, typecheck, lint, prettier, build, the isolation HTTP tests and every SQL statement were not run. The two `on conflict` clauses must match the expression indexes exactly (brief item 279).

### 4. Problems still open
- Nothing from the scope of 33-1 is missing.
- 33-2: cost estimate before a call, per-run and per-conversation limits, automatic pause, purge of `ai_runs`.
- 33-3: screens on web and mobile.
- Owner tasks from before still wait (model and price rows, budget rows, provider shapes, item 270). Until budget rows exist (now settable through `PUT /budgets`), the gateway refuses every call.
