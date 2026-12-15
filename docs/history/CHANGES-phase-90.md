# Phase 90 (old name 33D part 2): the platform_ops views; written, NOT run on a database

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`.

## 1. What was built (migration 40 `20261204130000_platform_ops_views.sql`)
- Eight class A views in the schema `platform_ops` (UTC days, security barrier): AI usage and provider health, AI cost by shop, agent runs, budgets, kill switches, job queue state, webhook event state, hand-entered costs (only the current row of each).
- Never a message, customer, order, payment, product, phone, email, payload, free-text reason or note, or the person who entered a cost.
- The platform AI role gets SELECT on exactly these eight views and nothing else. Every other role has no right on them.
- Nothing else changed: no table, function, policy or role.
- Tests: `backend/src/modules/ai/platform-ops-views.migration.guard.test.ts` (6) and `supabase/tests/platform_ops_views.sql`, whose first part is THE ENUMERATION TEST: every table, view and sequence of the database is checked one by one for the platform AI role.
- Docs: docs/01 section "Platform ops views". Brief: item 411, tables, log.

## 2. Tested
In the plain node stand-in: the new guard test (6), `isolation.guard.test.ts` (14), `data-map.guard.test.ts` (11) pass.

## 3. NOT tested
Migration 40 and the SQL test (not run; the enumeration test may find a right that migration 6 did not mean, which would be a real finding), real vitest, typecheck, lint.

## 4. Two things to know
1. `ai_runs.shop_id` is required, so the platform Company AI cannot record its own runs there. Phase 92 must decide (proposal: platform rows in `ai_runs` through a platform-only function).
2. The views run with the rights of the migration role, which must bypass row security. If your project runs migrations as another role, the views will be empty.

## 5. Next
Phase 91 (old 33D part 3): the report builders, the figures of the four reports. The two owner decisions of phase 89 (admin sign-in, which staff may enter costs) are still needed before phase 94.
