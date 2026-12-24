# MANIFEST-ci-fix-13.md (do not commit this file)

Not run: a workflow file cannot be tried here. It copies the pattern of the existing lockfile.yml (by hand, own branch, pull request) and follows the CI guard rules (top-level permissions, timeout on the job).

Files (same path in the repo root). One NEW file:
1. .github/workflows/format.yml

What it does: when you run it by hand (Actions tab, Format, Run workflow), it formats every file with Prettier, pushes to the branch chore/format and opens a pull request. Merge the pull request and the "Format (advisory)" job turns green. It never touches main by itself.

Not touched: "Unused code (advisory)" and "Dependency audit (advisory)" need their logs first.
Commit message: ci: add a manual Format workflow
