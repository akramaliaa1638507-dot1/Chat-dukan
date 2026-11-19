# MANIFEST-ci-fix-3.md (do not commit this file)

Not run: I have no database here. Fix is from reading the code and the CI log only.

This file REPLACES the privacy.sql of ci-fix-2 (it contains that fix too). Use this one.

Files (same path in the repo root):
1. supabase/tests/privacy.sql

Fix 1 (from ci-fix-2): worker inserting a merchant-recorded consent row is stopped by the row policy: 42501, not 23514.
Fix 2 (new): the two "result" checks (not an object, too big) ran with status processing to processing. The guard trigger refuses that (CD031) before the check constraint runs. Both statements now also set status = 'completed' (a legal move), so the check constraint 23514 is what fires. The migration and the backend are not changed (the backend sets status and result together).

Warning: the test stops at the first error, so lines after 142 of privacy.sql have never run and may show another error.

Commit message: fix(ci): privacy test result checks
