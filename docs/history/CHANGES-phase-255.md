# Phase 255: health alert email

## Built
- Migration 103: `private.health_alert_sends`, worker-only functions; the figures of 102 moved into one shared function.
- Scheduled job `maintenance.health_alert`, every 5 minutes: one email to `PLATFORM_OWNER_EMAIL` with the alerting checks. The same check is not emailed again for 3 hours.
- A failed send is not marked and is tried on the next run.
- SQL test and unit test. No screen change (nothing for web or phone).

## Needs
- The worker running, with `SENDGRID_API_KEY`, `EMAIL_FROM` and `PLATFORM_OWNER_EMAIL`.

## Tested
- Syntax check of the changed TypeScript files (no errors).
- The alert and rule tests run with a small stand-in for vitest: 7 of 7 passed.

## NOT tested
- Typecheck, lint, vitest, migrations 95 to 103, SQL tests, build, CI. No real email sent.

## Open problems
1. If the worker or the database is down, no email is sent. An outside uptime check is needed for that.
2. Only one recipient. The email text is English only.
3. A problem that ends and starts again within 3 hours is not emailed again until the 3 hours pass (Claude's choice).
