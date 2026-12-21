# 10. Backup and restore (phase 154, old name 56 part 1)

Written 2026-12-22 by Claude. Status: **scripts and a plan, written without a database. Nothing here has been run, and no backup has ever been restored.** A backup that was never restored is not counted (docs/03 section 10).
The runbooks (database restore, key compromise, and the others of docs/03 section 10 item 7) come in phase 155. This document is the backup side and the drill.

## 1. Targets (from docs/03 section 10 and brief 3.11)
Recovery point (RPO): a few minutes, target 5 to 15 minutes. Recovery time (RTO): 1 to 4 hours. These are targets, not measurements. The drill below measures the real numbers.

## 2. Three layers
| Layer | What it gives | Status |
| --- | --- | --- |
| 1. Platform backups and point-in-time recovery of the Supabase project | The only layer that can reach the RPO target (minutes) | NOT checked: whether the plan includes it, how long it keeps, whether it is encrypted. Verify in the Supabase dashboard before launch and write the answer here. |
| 2. Our own logical backup, `scripts/backup/backup.sh` | A copy that does not depend on the platform; RPO is as old as the last run (a day if run daily), so it does NOT replace layer 1 | Written, not run |
| 3. Storage files (the private bucket `customer-media`, migration 20261120120000) | Customer photos, voice notes, payment proofs | NOT solved. A database backup holds the file records, not the files themselves (verify this with Supabase). A copy plan for the files is open (section 7). |

## 3. What a database backup does NOT contain, and a recovery still needs
1. **The master keys** `SECRETS_KEYS` and `SECRETS_ACTIVE_KEY` (`backend/src/secrets/keyring.ts`). Stored credentials (for example WhatsApp tokens) are encrypted with them. Without the keys they cannot be read and every shop must connect again. Keep the keys in a vault that is NOT the database host, with at least two people who can open it. Never in the backup folder.
2. The environment settings of the backend, the worker and the web app (database address, Supabase keys, `WEBHOOK_SECRET_WHATSAPP`, `WEB_ORIGIN`, provider API keys, payment keys). Keep a list of the NAMES in the vault and the values in the vault.
3. Settings that live at the providers: the Meta app and the webhook address, Supabase project settings (sign-in providers, token keys, redirect addresses), DNS, and the hosting settings.
4. The migration ledger of Supabase (which migrations were applied). The backup saves the schemas `public`, `private` and `auth`, not the ledger. After a restore into a new project, mark migrations 1 to 60 as applied before the next deploy. How to do this was not tested.

## 4. The routine (to set up)
1. Run `scripts/backup/backup.sh` every day from a machine that is not the database host (for example a small scheduled job). Set `BACKUP_GPG_RECIPIENT` so the file is encrypted; the file holds personal data and encrypted credentials.
2. Keep 7 daily, 4 weekly and 3 monthly copies, in a place the production account cannot delete.
3. Alert when a day has no backup (to write in phase 155 with the observability alerts).
4. Restore one into a fresh database every month (section 5), and a full drill before launch and every quarter.

## 5. The restore drill
Needs a NEW EMPTY database made for the drill (a local PostgreSQL or a throw-away project), `pg_restore`, `psql`, and the backup with its `.sha256` and `.manifest.txt` files.
1. `BACKUP_FILE=./backups/chatdukan-<time>.dump.gpg TARGET_URL=postgresql://... CONFIRM_FRESH_TARGET=yes scripts/backup/restore-drill.sh` (`scripts/backup/restore-drill.sh` refuses a target that has tables, a target equal to `SOURCE_URL`, and a run without the confirmation).
2. It checks the checksum, decrypts, creates the roles (`scripts/backup/create-roles.sql`), restores, then compares the facts of the source with the restored copy (`scripts/backup/manifest.sql`).
3. Pass: no restore error and the `struct.*` lines identical (tables, tables with row level security, policies, indexes, definer functions, triggers). Row counts are shown for a person to judge. The `time.*` lines give the age of the backup: the start time minus the newest message, audit and webhook rows is the real RPO of that backup.
4. Then run `supabase/tests/run-all.sh` against the restored copy. It proves the policies and rights came back, not only the tables.
5. Time everything yourself, from "the database is lost" to "a test customer message is answered": finding the backup, making the database, setting the keys, deploying, switching traffic. The script times only the restore. That is the real RTO.
6. Write the result in `docs/runbooks/drill-log.md`. A failed drill is a finding: fix it, then run it again.
Expected first-run problems (not known, to find out): roles and grants that name Supabase roles, extensions the target does not have, the `auth` schema on a project that already has one.

## 6. A real restore
The step-by-step runbook is phase 155 ("database restore"). The order will be: stop the worker, make the new database, restore, set the keys, check with the manifest, run the SQL checks, deploy, switch traffic, start the worker, and replay the webhook events that arrived after the backup (the provider retries for a while; the inbox is idempotent, docs/03 section 31).

## 7. Open items
1. Which Supabase plan, and its real backup and PITR features and retention (not known here).
2. How to back up the storage files (bucket `customer-media`), and how long that takes to restore.
3. Where the daily backup runs, where it is kept, who holds the encryption key and the master keys.
4. Marking the migration ledger after a restore into a new project.
5. A drill has never been run. Until one passes, the RPO and RTO above are only wishes.
