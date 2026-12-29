# Phase 258: AI metrics and per shop usage (ends old 53)

## Built
- Migration 104 `private.admin_ai_usage(days)` and an index on `ai_runs.created_at`.
- `GET /v1/admin/ai/usage?days=1|7|30`; screen `/admin/ai-usage` (web only, admin panel exception), English and Urdu.
- Per AI: calls, failed, refused by our rules, average time, estimated cost per currency. The 20 busiest shops. Refused tool actions.
- SQL test and unit test.

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The usage service test run with a small stand-in for vitest and stubbed database code: 2 of 2 passed.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 104, SQL tests, build, CI. The screen was not opened.

## Open problems
1. Costs are our estimates from the price table, not the provider's invoice.
2. No alert on cost or on refused tool actions (docs/05 asks for them).
3. Shops are sorted by number of calls, not by cost.
4. The admin screens have no menu; each is opened by its address.
