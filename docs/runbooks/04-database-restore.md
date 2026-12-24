# 4. Database restore

Status: the plan is in `docs/10-backup-and-restore.md`. **No backup has ever been restored. Run the drill before you need this.** Not tried.

## Signs
The database is gone, corrupted, or a bad migration or a wrong delete destroyed data.

## First 5 minutes
1. S1. Stop writing: stop the worker first, then put the API in maintenance (stop it or return 503) so nothing new lands on a bad database.
2. If the platform still has point-in-time recovery, that is the first choice (a few minutes of data lost at most): note the exact time just before the damage. Do not touch the damaged database before you have decided.

## Diagnose
What exactly is damaged, since when, and is it still spreading (a running job)? Keep a copy of the damaged state if you can (a dump) for the review.

## Fix
1. **Platform restore (first choice):** restore the project to the time before the damage in the dashboard (steps depend on the plan: not confirmed here).
2. **Our own backup (second choice):** make a NEW database, run `scripts/backup/create-roles.sql`, restore the latest good `scripts/backup/backup.sh` file with `pg_restore --no-owner`, as in the drill (`scripts/backup/restore-drill.sh` does this against an empty drill database; for a real restore do the same steps yourself on the new live database).
3. Put the master keys back (`SECRETS_KEYS`, `SECRETS_ACTIVE_KEY`) and all environment settings on the API, the worker and the web app, and point them at the new database. Without the keys stored credentials cannot be read: shops reconnect WhatsApp.
4. Mark migrations 1 to 60 as applied in the new project's ledger (the backup does not carry the ledger; how was not tested).
5. Compare the restored database with the source's `.manifest.txt` (`scripts/backup/manifest.sql`): the structure lines must be identical.
6. Start the API, then the worker. Webhook events that arrived after the backup come again from the providers for a while (the inbox ignores duplicates); orders and messages created after the backup and not retried by anyone are lost: list the time gap.

## Verify
Run `supabase/tests/run-all.sh` against the restored copy first when time allows; then a test customer message end to end; then `loadtests/verify/invariants.sql` (all queries return no rows).

## After
Write the real RTO and RPO in `docs/runbooks/drill-log.md` as a real event. Tell merchants exactly which period of data may be missing.

## Gaps
Never run. Storage files (bucket `customer-media`) have no backup plan (docs/10 section 7). The plan, PITR and retention of the Supabase project are not known.
