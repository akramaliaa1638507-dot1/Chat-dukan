# MANIFEST-ci-fix-2.md (do not commit this file)

Not run: I have no database here. Fix is from reading the code and the CI log only.

Files (same path in the repo root):
1. supabase/tests/privacy.sql

Fix: line 102 (now 103). The job role inserts a merchant-recorded consent row with no recorder. The row policy stops it first (42501), before the check constraint (23514). The test expected the wrong code. Changed to 42501. The migration is not changed.

Warning: the test stops at the first error, so later lines of privacy.sql have never run and may show another error.

Not touched: Typecheck, Build, Mobile bundle (logs needed).
Commit message: fix(ci): privacy test expects the row policy error
