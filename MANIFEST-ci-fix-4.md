# MANIFEST-ci-fix-4.md (do not commit this file)

Not run: I have no database here. Fix is from reading the code and the CI log only.

Files (same path in the repo root). One NEW file:
1. supabase/migrations/20261119130000_human_actor_delete_fix.sql

Problem: settings.sql line 87 (duplicate key shop_languages_one_dashboard). The guard function private.require_human_actor() ended with "return new". On a DELETE that is null, and a BEFORE ROW trigger returning null silently skips the row. So "delete from public.shop_languages" deleted nothing. This is a real bug, not only a test bug: the settings service replaces the language set by delete then insert.

Fix: new migration, create or replace the function, returns old on DELETE. The human-only check is unchanged. Only shop_languages uses this guard on DELETE; the other tables use it on insert or update only.

Needs: the database gets the new migration (CI applies all migrations in order). If you already applied migrations to a real database, run this file there too.
Warning: settings.sql stops at its first error, so later lines have never run and may show another error. The next files (catalog.sql and on) have not run either.

Commit message: fix(db): human actor guard must not cancel deletes
