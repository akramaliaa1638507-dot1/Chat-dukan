# 07. CI guide (for the owner, simple steps)

CI is the robot on GitHub that checks the whole project when you push. You run it when YOU have time. No phase waits for it.

## First time only (do these in order)
1. Push the project to GitHub (branch `main` or `next-migration`; CI runs on both, and on every pull request).
2. GitHub, your repository, tab **Actions**, workflow **Lockfile**, button **Run workflow**. Wait until it is green.
3. It makes a pull request called "chore: add pnpm-lock.yaml". If you do not see one, open a pull request from the branch `chore/lockfile` yourself. Merge it.
4. After that CI installs exactly the versions in the lockfile. The first run will probably be red: that is normal, the code was written without a compiler.

## Every time after
1. Push your changes (or open a pull request). Tab **Actions**, workflow **CI**.
2. Green `ci-ok` means every required check passed. It does NOT mean ready for production.
3. Red: open the red job, copy the last 40 lines of the red step, send them to Claude with the job name. Claude names the file first, then gives the corrected file (brief rule 7).

## What each job checks
| Job | What it catches |
|---|---|
| Lint | style and unsafe code patterns |
| Typecheck | wrong types, missing imports, wrong versions of libraries |
| Tests (shared) | shared logic, translations (English and Urdu), screen rule checks for web and mobile, the CI files themselves |
| Tests (backend) | backend logic and routes (with fakes) |
| Build | the backend, shared package and website really build |
| Mobile bundle | the phone app really bundles (no store account needed) |
| Database (Supabase) | all migrations apply in order on a real local Supabase, all SQL checks pass, the stock concurrency test runs (it cannot be skipped here) |
| Secret scan | passwords or keys committed by mistake |
| Browser tests (advisory) | Playwright opens the built website in Chromium: home page, chat window, security headers; shown red but does not block yet |
| Unused code (advisory) | knip: unused files, exports and packages; shown red but does not block yet (the first run will probably be noisy) |
| ci-ok | green only when all of the above are green |
| Format (advisory) | files not formatted; shown red but does not block |
| Dependency audit (advisory) | known vulnerable packages; shown red but does not block yet |
| CodeQL, Dependency review | deeper security checks; only on PUBLIC repositories (a private repository needs GitHub Code Security) |

## Settings only you can switch on in GitHub
1. Branch protection on `main`: require a pull request and the check named `ci-ok`; block force pushes (a private repository on a free plan may not enforce this: check your plan).
2. Settings, Actions, General: allow GitHub Actions to create pull requests (for the Lockfile workflow).
3. Security: Dependabot alerts and secret scanning on.

## What this does not cover yet (planned, in this order)
1. Component tests of the web screens (needs a React test setup): with phase 20.
2. End-to-end tests with a real backend and database (a first set of browser tests exists, without backend): add per phase.
3. Backend tests against the real database for each repository (today most backend tests use fakes, so the real SQL is checked by the SQL files only): add per phase.
4. AI agent tests with a fake model (tool misuse, injection, cross-scope): with 33A. Evaluation sets: phase 29. Never real AI providers in CI.
5. Mobile unit tests (jest-expo) when the phone app has logic of its own: today its logic lives in `shared`.
6. React and Next lint rules (hooks, Next): after the first green run, so versions can be checked.
7. Load tests (k6) and the security review: phase 55.
