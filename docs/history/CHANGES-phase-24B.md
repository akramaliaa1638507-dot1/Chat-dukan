# Phase 24: AI provider layer and gateway (steps 24A and 24B)

Written without a runner, CI or database. Nothing was built or run. No real provider was called.

## Steps

| Step | What | Status |
|------|------|--------|
| 24A | Adapters for OpenAI, Anthropic, Gemini; error classes; retry; circuit breaker; fallback (report in `docs/history/CHANGES-phase-24A.md`) | COMPLETE in code, not run |
| 24B | The gateway, its tables and its SQL ports | COMPLETE in code, not run |

## What 24B added

- `supabase/migrations/20261120150000_ai_gateway.sql` (migration 26): tables `ai_providers` (three keys seeded), `ai_models`, `ai_routes` (platform data, no grants to the backend roles), `ai_runs` (tenant table, append only, one row per call, codes and numbers only). Readers `private.ai_get_route`, `private.ai_get_price`, `private.ai_budget_check` (definer, empty search path, worker only).
- `backend/src/modules/ai/gateway/`: `types.ts`, `cost.ts`, `gateway.ts`, `sql-ports.ts` and tests (`gateway.test.ts`, `sql-ports.test.ts`, `gateway.guard.test.ts`).
- Order inside `AiGateway.call`: identity and scope shape, kill switch (error means blocked), budget (error or no budget means refused), route, who may use the route, prices before the call, provider call with fallback, cost from the price of the target that answered, Zod check, one `ai_runs` row.
- `worker.ts` builds the gateway (nothing calls it yet). Isolation registry (TypeScript and SQL), data map and `run-all.sh` updated. SQL check `supabase/tests/ai_gateway.sql`.

## What is NOT done (nothing from the scope of 24B is missing, these are owner tasks and later phases)

- Model names and prices: none chosen, none seeded. Owner adds rows to `ai_models` and `ai_routes` (brief item 258).
- Budget rows: a shop needs budget rows in `ai_budgets` before its first AI call, because no budget means refused (item 259).
- Platform scope calls are refused until the platform runtime exists (33D, 53B).
- Prompt version check: phase 25.

## What was checked

Syntax check of every touched TypeScript file, and a typecheck of the gateway folder with stub types for `zod`, `pg` and `vitest` (no errors in the gateway or provider files). The SQL was never run on PostgreSQL. See brief item 260 for the most likely first failures.
