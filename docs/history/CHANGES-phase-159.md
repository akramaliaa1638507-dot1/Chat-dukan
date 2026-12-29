# Phase 159 (account deletion, part 1 of 3): decisions and the database
Migration 61 (`20261224120000_account_deletion.sql`). NOT run: the SQL, vitest, typecheck, lint. Run here in plain Node: every condition of the guard test (all true), the security scan (no findings).

New:
- supabase/migrations/20261224120000_account_deletion.sql, supabase/tests/account_deletion.sql (and in run-all.sh)
- docs/13-account-deletion.md
- backend/src/account-deletion.guard.test.ts
Changed:
- backend/src/isolation/registry.ts, supabase/tests/isolation_suite.sql, backend/src/modules/privacy/data-map.ts (the new table; profiles note)
- docs/README.md, docs/12-store-publishing.md, PROJECT-BRIEF.md (item 479)
Replaces CHANGES-phase-158.md.

Finding: eight foreign keys to profiles block deleting a person and their guard triggers forbid set null, so the profile is erased in place and the link to auth.users is dropped.
Next: THE REAL RUN, then phase 160 (backend, worker, Supabase delete), 161 (screens).
