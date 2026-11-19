# MANIFEST-ci-lint-fix.md (do not commit this file)

Not built, not run, not linted: no network and no packages in my box. Fixes are from reading the CI log only.

Files (copy over the same paths in the repo root):
1. eslint.config.mjs
2. frontend/app/mfa-panel.tsx
3. shared/src/ci.guard.test.ts
4. shared/src/hooks/auth-provider.ts

What each fixes (Lint job, 29 errors):
1. eslint.config.mjs: names starting with `_` are now ignored when unused (13 errors in 9 files); widget.js gets browser globals and its unused `catch (e)` is allowed (13 errors).
2. mfa-panel.tsx: removed the `eslint-disable` comment for a rule the config does not have (1 error).
3. ci.guard.test.ts: regex two spaces written as ` {2}` (1 error).
4. auth-provider.ts: `AuthFailure` imported with `import type` (1 error).

Not touched: Database (Supabase) job, Typecheck, Build, Mobile bundle, the advisory jobs.
Commit message: fix(ci): lint errors
