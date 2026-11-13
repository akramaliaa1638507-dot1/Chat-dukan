# CHANGES-phase-CI.md (test and CI infrastructure, owner revision 5)

Not a numbered phase. Nothing was run: the sandbox has no network, no pnpm packages, no Supabase CLI and no GitHub. The guard logic was checked with a plain Node shim, and a deliberately broken script was caught by it.

## 1. What was built
1. `.github/workflows/ci.yml` split into jobs: Lint, Typecheck, Tests (shared, backend), Build, Mobile bundle (`expo export`), Database (local Supabase: all migrations, all SQL checks, the concurrency test), Secret scan, plus advisory Format and Dependency audit. One required check, `ci-ok`. Least-privilege permissions, time limits, a newer push cancels the old run.
2. `.github/actions/setup`: Node 22, pnpm, install. Frozen lockfile as soon as `pnpm-lock.yaml` exists; before that it warns and installs without it (the old CI would probably have failed first on the pnpm cache without a lockfile).
3. `.github/workflows/lockfile.yml`: run by hand, creates the lockfile and opens a pull request.
4. `codeql.yml`, `dependency-review.yml` (public repositories only), Dependabot groups, and ignores for React, React Native and Expo (they must move with the Expo SDK).
5. `supabase/config.toml` (PostgreSQL 17, no seed) and `.gitignore` entries.
6. `stock.concurrency.test.ts` fails instead of skipping when `REQUIRE_TEST_DATABASE=1` (set by the database job).
7. Silent test scripts removed: frontend and mobile have no `test` script (they have no tests); shared no longer uses `--passWithNoTests`.
8. `shared/src/ci.guard.test.ts` (13 checks): required jobs and `ci-ok`, permissions and time limits, the database job cannot skip, installs go through the setup action, no echo or empty-pass test script, no skipped or focused test, `run-all.sh` runs every SQL file, migration names ordered.
9. Docs: `docs/07-ci-guide.md` (phone steps, job table, what is not covered), README, mobile README, docs/06 section A, brief (row CI, items 181 to 185, log). The 19C report moved to docs/history.

## 2. What was tested
Syntax of the guard test and logic of its checks (plain Node, 13 checks pass; one deliberate `echo` test script was caught). Nothing else.

## 3. What was NOT tested
Every workflow (never ran on GitHub), the setup action, `hashFiles` in a composite action, `supabase start` with the written config, `expo export`, `pnpm install` with these versions, the guard test under vitest.

## 4. Problems still open
Brief items 181 to 185: likely first failures, advisory jobs, public-repository-only security jobs, the pull request rule of the default token, and what is deliberately not added yet (component and end-to-end tests, real-database repository tests, agent tests, lint plugins).
