# 11. Runaway AI cost

Status: written from docs/05 sections 13 and 9.7d, `supabase/migrations/20261102120000_ai_governance.sql` (`ai_budgets`, `ai_kill_switches`), `backend/src/routes/admin-company-ai.ts` and `backend/src/routes/ai-limits.ts`. Not tried.

## Signs
The cost report or the provider's billing page shows spend far above normal; a budget alarm; one shop or one agent kind uses a lot of calls; many calls from a loop.

## First 5 minutes
1. Stop the spending, then look: `AI_DISABLED_SCOPES=all` on the API and the worker (restart; needs no database), or the narrower `shops` or `platform`. Or the flags `ai.merchant_assistant.enabled` and `ai.company_assistant.enabled` at `/admin/flags` (the customer chat agent has no flag).
2. For ONE shop: a shop kill switch (`PUT /v1/shops/:shopId/ai/limits/kill-switches`) or a budget of zero (`PUT .../budgets`; budgets are per shop, agent kind and day or month; the gateway blocks a call that would pass the budget and fails closed).
3. Tell the provider-side owner to set a hard monthly limit on the account if one is not set.

## Diagnose
1. Platform view: `GET /v1/admin/company-ai/costs` (platform staff) and the scheduled report; per shop: `GET /v1/shops/:shopId/ai/limits/usage`.
2. Group `public.ai_agent_runs` by shop, agent kind and hour: a loop shows as one conversation with very many runs; a flood shows as many shops.
3. Per-call limits that should have stopped it: 40 calls an hour per conversation, 120 a minute per shop, a bound on steps and tool calls per run (`backend/src/modules/ai/runtime/bounds.ts`), and automatic pause after repeated refusals. If a limit did not hold, that is a bug.
4. Prices: a wrong price table makes cost look low or high; compare with the provider's invoice.

## Fix
Fix the cause (loop, flood, a prompt that is too long, a bad route to an expensive model), then release the switches in the reverse order and watch the first hour. Correct a wrong recorded cost through `POST /v1/admin/company-ai/costs/:id/correct`, never in SQL.

## Verify
Spend per hour back to normal; the budgets block as intended (`loadtests`-style check on staging); the provider's balance agrees with our report.

## After
Add an alert for cost per hour per scope (the alert list is design only). Add a test for the limit that failed.

## Gaps
No hard stop on the provider side is confirmed. The alert wiring does not exist. Whether the budgets cover the company assistant (platform scope) at the same strength was not checked.
