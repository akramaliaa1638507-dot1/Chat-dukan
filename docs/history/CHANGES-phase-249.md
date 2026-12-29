# Phase 249: company AI budget

## Built
- Migration 97; `GET` and `POST /v1/admin/ai/company-budget`; company budget box on `/admin/ai` (web only); English and Urdu; SQL test lines.

## Tested
- Syntax check of the changed TypeScript files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 97, SQL tests, build, CI. The screen was not opened.

## Open problems
1. A budget can be set to 0 but not deleted.
2. CI has not run since phase 246.
