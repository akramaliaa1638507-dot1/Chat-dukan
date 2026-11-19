# MANIFEST-ci-fix-6.md (do not commit this file)

Not run against a database (none here). The new run-all.sh logic was only tried with a fake psql, so the failure listing and exit code work; the SQL itself is untested.

Files (same path in the repo root):
1. supabase/tests/run-all.sh
2. supabase/tests/webhooks.sql

1. run-all.sh: no longer stops at the first error. Every file runs to the end, each failed statement is rolled back alone (ON_ERROR_ROLLBACK), result tables are hidden, errors stay in the log. At the end it lists the failed files and exits 1. One CI run now shows ALL database errors. Same list of files, still a strict check (any error fails the job).
2. webhooks.sql line 134: shop B blanked the event 'evt-1', which belongs to shop A. Shop B's event is 'evt-2'. Test typo; migration not changed.

Note: an early error can cause later ones, so fix from the top of the list and send the whole log.

Commit message: test(db): run-all reports every error; fix webhooks test typo
