# Phase 251: failed jobs

## Built
- Migration 99; `GET /v1/admin/jobs/dead`, `POST /v1/admin/jobs/retry`; screen `/admin/jobs` (web only); English and Urdu; SQL test and service test.
- Uses the existing dead letter list and replay (phase 18).

## Tested
- Syntax check of the changed TypeScript files and the security scan.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 99, SQL tests, build, CI. The screen was not opened.

## Open problems
1. A retry can send an old or second message. Handlers were not checked one by one for this.
2. Only the newest 50 jobs, no filter, no bulk retry, no way to dismiss a job.
3. No menu link; open `/admin/jobs` by address, like the other staff screens.
