# CHANGES-ci-update.md (CI on two branches, browser tests, unused code check)

Nothing was built, installed or run (no network). Only file edits and a text check of the YAML indentation.

## What changed
1. `ci.yml` and `codeql.yml`: pushes to `main` AND `next-migration` start the checks (pull requests already did).
2. New job `e2e` (advisory): Playwright, Chromium, runs against the built website. Files: `frontend/playwright.config.ts`, `frontend/e2e/headers.spec.ts`, `frontend/e2e/pages.spec.ts`.
3. New job `unused` (advisory): knip, config `knip.json`, script `pnpm knip`.
4. `package.json` (root: knip) and `frontend/package.json` (@playwright/test, script `e2e`) changed: run the Lockfile workflow again.
5. `shared/src/ci.guard.test.ts`: checks both branches and the two new jobs.
6. `.gitignore`, `docs/07-ci-guide.md`, `PROJECT-BRIEF.md` (item 201, log). Phase 21 report moved to docs/history.

## NOT tested
Everything above. Expect red in the first run of `e2e` and `unused`; they do not block `ci-ok`. See brief item 201.

Next: phase 22.
