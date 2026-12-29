# Phase 254: system health alerts (old 53, first phase)

Old 53 (observability) takes four phases: 254 health alerts, 255 alert email to staff, 256 request logs and error reporting (Sentry), 257 AI metrics and per shop usage.

## Built
- Migration 102 `private.admin_health()`: counts and ages only, read by support, engineer, super_admin.
- `GET /v1/admin/health/checks`; screen `/admin/health` (web only, admin panel exception), re-read every minute; English and Urdu.
- Checks: failed (dead) jobs above 0; oldest waiting job above 300 s; oldest waiting incoming event above 300 s; AI runs failed in the last hour above 10% (only with 10 or more runs).
- SQL test and unit test.

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The health rules, run directly with four cases: results as expected (not through vitest).

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 102, SQL tests, build, CI. The screen was not opened.

## Open problems
1. No alert is sent to anyone yet (255).
2. A job stuck in "processing" is not counted.
3. AI figures cover shop agent runs only, not the company AI or single replies outside runs. Limits are guesses (Claude's proposal).
