# Phase 253: agent run history

## Built
- Migration 101; `GET /v1/admin/ai/runs`; screen `/admin/runs` (web only); English and Urdu; SQL test.

## Tested
- Syntax check of the changed TypeScript files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 101, SQL tests, build, CI. The screen was not opened.

## Open problems
1. Platform approval inbox not built; moved to 53C.
2. Only the newest 50 runs, no shop filter, no tool call detail.
3. The SQL test checks access and shape only, with no run rows.
