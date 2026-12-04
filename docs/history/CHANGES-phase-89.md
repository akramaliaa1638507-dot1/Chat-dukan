# Phase 89 (old name 33D part 1): the database foundation of the Company AI reports; written, NOT run on a database

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Old phase 33D was far too big for one reply and is now SIX phases (89 to 94); every later phase number moved forward by 5. Reports of earlier phases: `docs/history/`.

## 1. What was built (migration 39 `20261204120000_platform_reports_costs.sql`)
- `platform_cost_entries`: costs entered by hand (month, category, vendor, amount, currency, note, who entered it). A person only (fail closed), never changed, a correction adds a row and marks the old one superseded, never deleted. NO write path yet (nothing granted, no function).
- `platform_reports`: backend-built figures, a narrative set once with a "checked" flag, delivery time set once, author (the platform Company AI agent or none), `created_at` for the 12 month retention. One report per kind and period. The figures never change.
- Both tables are closed platform tables (no grant to any backend role, row security on). The report job writes through three functions granted to `app_worker` only: `store_platform_report` (idempotent), `finish_platform_report`, `mark_platform_report_delivered`.
- Registered: isolation registry (TS and SQL lists), data map (reports kept 365 days). Docs: docs/01 section "Platform costs and stored reports". Brief: item 410, the 33D split, new numbers.

## 2. Tested
In the plain node stand-in: `platform-reports.migration.guard.test.ts` (7), `isolation.guard.test.ts` (14), `data-map.guard.test.ts` (11) pass.

## 3. NOT tested
Migration 39 and `supabase/tests/platform_reports_costs.sql` (not run; expect small fixes), real vitest, typecheck, lint.

## 4. OWNER DECISIONS needed before phase 94
1. Costs are meant to be entered through the "admin API", but no admin sign-in exists yet. Proposal: a small admin route guard in phase 94 that checks `private.admin_users` (active, MFA on) through one security definer function.
2. Which staff roles may enter costs. Proposal: `finance` and `super_admin`.
Until you decide, nothing can write a cost entry.

## 5. Next
Phase 90 (old 33D part 2): the `platform_ops` views, the read-only rights of the platform AI role and the table-enumeration isolation test.
