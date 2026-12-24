#!/usr/bin/env bash
# Phase 154: our OWN logical backup of the database (docs/10-backup-and-restore.md). It is a second copy next to the platform's backups, kept somewhere else. Read-only on the source.
#   SOURCE_URL=postgresql://... OUT_DIR=./backups [BACKUP_GPG_RECIPIENT=<key id>] scripts/backup/backup.sh
# Output in OUT_DIR: chatdukan-<UTC time>.dump (or .dump.gpg), its .sha256, and a .manifest.txt (facts about the source, see manifest.sql).
# The file holds personal data and encrypted credentials: only the owner may read it (umask 077); keep it encrypted (BACKUP_GPG_RECIPIENT) and off the machine that runs the database.
# Needs pg_dump and psql (same major version as the server), sha256sum, and gpg when encrypting. Written without a database: NOT run yet. Schemas saved: public, private, auth.
set -euo pipefail
umask 077

: "${SOURCE_URL:?set SOURCE_URL (the database to back up)}"
OUT_DIR="${OUT_DIR:-./backups}"
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
for tool in pg_dump psql sha256sum; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }
done

mkdir -p "$OUT_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
base="$OUT_DIR/chatdukan-$stamp"
started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Facts about the source first, then the dump. (On a live database a few rows can change in between; the drill treats row counts as information only.)
psql "$SOURCE_URL" -v ON_ERROR_STOP=1 -At -f "$dir/manifest.sql" > "$base.manifest.txt"
echo "time.backup_started_at=$started" >> "$base.manifest.txt"

pg_dump "$SOURCE_URL" --format=custom --no-owner --schema=public --schema=private --schema=auth --file="$base.dump"

final="$base.dump"
if [[ -n "${BACKUP_GPG_RECIPIENT:-}" ]]; then
  command -v gpg >/dev/null || { echo "missing tool: gpg" >&2; exit 2; }
  gpg --batch --yes --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "$base.dump.gpg" "$base.dump"
  rm -f "$base.dump"
  final="$base.dump.gpg"
else
  echo "WARNING: BACKUP_GPG_RECIPIENT is not set: the backup file is NOT encrypted. It holds personal data. Encrypt it before it leaves this machine." >&2
fi

( cd "$OUT_DIR" && sha256sum "$(basename "$final")" > "$(basename "$final").sha256" )
echo "Backup written: $final"
echo "Next: store it away from this machine, and prove it restores (scripts/backup/restore-drill.sh). A backup that was never restored is not counted."
