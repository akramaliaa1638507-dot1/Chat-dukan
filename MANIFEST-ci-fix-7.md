# MANIFEST-ci-fix-7.md (do not commit this file)

Not run: I have no database here. Fixes are from reading the code and the CI log only.

Files (same path in the repo root). Both REPLACE the files of ci-fix-6 (webhooks.sql includes the evt-2 fix):
1. supabase/tests/webhooks.sql
2. supabase/tests/customers.sql

webhooks.sql (4 errors, all from 2 test mistakes; migration not changed):
- lines 193 and 196: fail_webhook_event(...) was called without the 5th argument, so the maximum was its default 10, not 3. Now passes `false, 3`. This fixes the first error and the next 2, which only followed from it (the first block was rolled back, so the retry event stayed claimable).
- line ~220: the event id was read inside the worker role, which only sees rows of its own shop context (none set), so the id was null and the function answered 'ignored'. The id is now read as owner first (set_config test.stuck_1).

customers.sql (1 error): the identity used already had a thread, so the one-thread key (23505) answered before the foreign key (23503). The test now first adds a second identity without a thread (a0000000-...-f2, customer c2, shop A) and uses it. Migration not changed.

Not changed: no migration. The other SQL files showed no errors in the log.
Commit message: fix(ci): webhooks and customers SQL tests
