# Phase 161: account erase after the wait (MIGRATION 62). NOT RUN.
New: supabase/migrations/20261225120000_account_erase.sql; supabase/tests/account_erase.sql; backend/src/modules/account-deletion/{erase,erase.test}.ts; backend/src/account-erase.guard.test.ts
Changed: supabase/tests/run-all.sh, backend/src/jobs/{catalog,maintenance}.ts, backend/src/worker.ts, backend/src/isolation/registry.ts (job type), backend/src/modules/account-deletion/index.ts, docs/13-account-deletion.md, PROJECT-BRIEF.md, this file.
Until phase 162 an erased person still has a sign-in at Supabase. Do not launch before 162.
