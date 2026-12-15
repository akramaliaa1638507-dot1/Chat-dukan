# Phase 91 (old name 33D part 3): the report builders; written, NOT run on a database

Phase numbers are the flat ones of `PROJECT-BRIEF.md` section 0B. Reports of earlier phases: `docs/history/`.

## 1. What was built (no migration)
`backend/src/modules/ai/platform-reports/`:
- `source.ts`: fixed SELECTs over the eight `platform_ops` views of phase 90 and nothing else. Values only as parameters. More than 20,000 rows from one view: the report fails, no partial figures.
- `builders.ts`: the BACKEND builds the figures of the four reports (`ai_cost`, `ai_usage`, `ai_provider`, `platform_health`). No model is involved. Output is one JSON object of sections (size under 200 KB) that phase 93 stores in `platform_reports.tables`.
- `period.ts`: whole UTC days, at most 92, not in the future; daily and weekly helpers for the schedule.
- `types.ts`, `index.ts`.
- Rules in the figures: money never added across currencies; hand-entered costs in their own sections (never merged into the AI estimate); distinct shops counted from the per-shop view; worst daily p95 (percentiles cannot be merged); snapshot sections marked `snapshot_now`.
- Docs: docs/01 section "Platform report builders". Brief: item 412, tables, log.

## 2. Tested
In a plain node stand-in (a small vitest stand-in, not the real vitest): 23 tests pass (`period.test.ts` 5, `builders.test.ts` 10, `source.test.ts` 3, `reports.guard.test.ts` 5). The new files typecheck against stubs for `pg`, `vitest` and node.

## 3. NOT tested
The real vitest, the real typecheck with the project packages, lint, knip, and everything on a database: the views of migration 40 are not applied yet, so the SQL in `source.ts` has never run.

## 4. Two things to know
1. The costs of the platform Company AI itself are not in the figures yet (its runs have no place in `ai_runs`, which needs a shop). Phase 92 decides this. The cost report says so in a note.
2. Nothing calls the builders yet. Which database login runs them (`app_platform_ai` has no login by design) is phase 92 and 93.

## 5. Next
Phase 92 (old 33D part 4): the platform agent path (no shop, platform budget and kill switch, the model narrative and its consistency check). The two owner decisions of phase 89 (admin sign-in, which staff may enter costs) are still needed before phase 94.
