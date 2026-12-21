#!/usr/bin/env bash
# Phase 154: the RESTORE DRILL (docs/10-backup-and-restore.md section 5). Restores one of our own backups (backup.sh) into a NEW EMPTY database and compares it with the source's manifest.
#   BACKUP_FILE=./backups/chatdukan-<time>.dump[.gpg] TARGET_URL=postgresql://... CONFIRM_FRESH_TARGET=yes scripts/backup/restore-drill.sh
# TARGET_URL must be a database made only for this drill (a local Postgres or a throw-away project). It is NEVER the live database: the script refuses a target that already has tables of ours,
# refuses a target equal to SOURCE_URL when that is set, and refuses to run without CONFIRM_FRESH_TARGET=yes.
# Prints the measured restore time (part of the RTO), the age of the backup (the RPO) and every difference. Exit 0 only when the restore had no errors and the structure is identical.
# Credentials inside the data are encrypted with SECRETS_KEYS (docs/03 section 5): this drill does not need the keys, but a real restore does (see the doc). Written without a database: NOT run yet.
set -euo pipefail

: "${BACKUP_FILE:?set BACKUP_FILE}"
: "${TARGET_URL:?set TARGET_URL (an empty database made for this drill)}"
[[ "${CONFIRM_FRESH_TARGET:-}" == "yes" ]] || { echo "Set CONFIRM_FRESH_TARGET=yes: the target must be a NEW empty database made for this drill." >&2; exit 2; }
if [[ -n "${SOURCE_URL:-}" && "$SOURCE_URL" == "$TARGET_URL" ]]; then
  echo "TARGET_URL is the same as SOURCE_URL. Refusing." >&2
  exit 2
fi
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for tool in pg_restore psql sha256sum diff; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }
done
[[ -f "$BACKUP_FILE" && -f "$BACKUP_FILE.sha256" ]] || { echo "Need the backup file and its .sha256 next to it." >&2; exit 2; }

existing="$(psql "$TARGET_URL" -At -c "select count(*) from pg_tables where schemaname in ('public', 'private')")"
if [[ "$existing" != "0" ]]; then
  echo "The target already has $existing tables in public or private. It must be a NEW empty database. Refusing." >&2
  exit 2
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
t0="$(date +%s)"

( cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "$BACKUP_FILE").sha256" )
dump="$BACKUP_FILE"
if [[ "$BACKUP_FILE" == *.gpg ]]; then
  command -v gpg >/dev/null || { echo "missing tool: gpg" >&2; exit 2; }
  gpg --batch --yes --decrypt --output "$work/restore.dump" "$BACKUP_FILE"
  dump="$work/restore.dump"
fi

psql "$TARGET_URL" -v ON_ERROR_STOP=1 -q -f "$dir/create-roles.sql"
restore_errors=0
pg_restore --no-owner --jobs 4 --dbname "$TARGET_URL" "$dump" 2> "$work/restore.log" || restore_errors=1
if grep -q "error:" "$work/restore.log"; then restore_errors=1; fi
t1="$(date +%s)"

psql "$TARGET_URL" -v ON_ERROR_STOP=1 -At -f "$dir/manifest.sql" > "$work/restored.txt"
manifest="${BACKUP_FILE%.gpg}"
manifest="${manifest%.dump}.manifest.txt"
[[ -f "$manifest" ]] || { echo "Missing $manifest (made by backup.sh)." >&2; exit 2; }

echo "== restore log (errors only) =="
grep "error:" "$work/restore.log" || echo "(none)"
echo "== structure: backup source vs restored copy (must be identical) =="
struct_ok=1
diff <(grep '^struct\.' "$manifest") <(grep '^struct\.' "$work/restored.txt") && echo "identical" || struct_ok=0
echo "== rows: source at backup time vs restored (differences are for a person to judge) =="
diff <(grep '^rows\.' "$manifest") <(grep '^rows\.' "$work/restored.txt") && echo "identical" || echo "(differences above)"
echo "== age of the backup (RPO): the backup started at the first time; the newest rows it holds are the others =="
grep '^time\.' "$manifest"
echo "== measured restore time (restore only, from checksum to the last check): $((t1 - t0)) seconds =="
echo "A real recovery also includes finding the backup, making the database, setting the keys (SECRETS_KEYS), deploying and switching traffic: time all of it in a drill and write it in docs/runbooks/drill-log.md."

if [[ "$restore_errors" -ne 0 || "$struct_ok" -ne 1 ]]; then
  echo "DRILL FAILED: read the errors and the differences above." >&2
  exit 1
fi
echo "DRILL PASSED (structure identical, no restore errors). Now run supabase/tests/run-all.sh against the restored copy, then record the drill."
