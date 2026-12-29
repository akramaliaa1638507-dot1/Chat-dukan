# Phase 262: offline check of phases 247 to 261

No new feature. No migration.

## Fixed (each would have failed CI)
1. Admin and support-access route prefixes were missing from `ALLOWED_MOUNTS` (isolation guard, two tests). Includes `/v1/admin/health` from phase 254.
2. The admin module guard of phase 96 did not allow the later files that run SQL. They are now named, with their own rule.
3. The Telegram guard expected the worker line from before phase 260.

## Checked
- Type check of `backend/src` and `shared/src` with most outside packages replaced by empty stand-ins, compared with phase 253: no new error that was not caused by a stand-in. Anything typed by express or pino was not really checked.
- Tests run with a home-made runner instead of vitest: 4277 passed; 11 failed because of the runner or the stand-ins; 35 test files could not load (package missing).
- The security scan script on the project: no findings.

## NOT checked
- Real vitest, lint, `tsc` with real packages, migrations 95 to 105, SQL tests, web and mobile type check and build, CI.
- Route tests that need `jose` or `supertest`.

## Open problems
1. The code is still not proven. CI is needed.
