# MANIFEST-ci-fix-5.md (do not commit this file)

Not run: I have no database here. Fix is from reading the code and the CI log only.

Files (same path in the repo root):
1. supabase/tests/catalog.sql

Problem: catalog.sql line 61. A category that is its own parent is stopped by the check constraint catalog_categories_not_own_parent (23514) before the foreign key is looked at. The test expected 23503.
Fix: that line now expects 23514. One new line added so the foreign key is still tested: a parent that does not exist ('no_such_parent') expects 23503. The migration is not changed.

Warning: catalog.sql stops at its first error, so lines after 62 and all later test files (catalog_import.sql and on) have never run and may show more errors.

Commit message: fix(ci): catalog test expects the check constraint error
