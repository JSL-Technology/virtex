#!/usr/bin/env bash
# Logical backup of the Virtex database (audit 2026-12-12, H-07).
#
#   tools/db/backup.sh [output-dir]
#
# Reads the connection from the usual variables (DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD,
# DB_NAME). Writes `<db>-<UTC timestamp>.dump` (pg_dump custom format, compressed) and its
# `.sha256` beside it. With BACKUP_GPG_RECIPIENT set, the dump is encrypted to that key and the
# plaintext is never left on disk. With BACKUP_KEEP_DAYS set, older dumps in the output dir are
# removed — the DUMPS, never a record in the database: fiscal records are held by the database
# itself (FiscalRecordRetention1790080000000) and the off-site copies by the storage's own policy.
#
# This is the logical copy that proves a restore works (tools/db/restore-test.sh). The production
# recovery point objective is met by continuous WAL archiving / managed point-in-time recovery,
# described in docs/operacion/conservacion-fiscal.md; a nightly dump alone loses up to a day.
set -euo pipefail

out="${1:-./backups}"
mkdir -p "$out"
: "${DB_NAME:?DB_NAME is required}"
export PGHOST="${DB_HOST:-localhost}" PGPORT="${DB_PORT:-5432}" PGUSER="${DB_USERNAME:-postgres}"
[ -n "${DB_PASSWORD:-}" ] && export PGPASSWORD="$DB_PASSWORD"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$out/${DB_NAME}-${stamp}.dump"

if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  file="$file.gpg"
  pg_dump --format=custom --compress=9 --no-owner --dbname="$DB_NAME" \
    | gpg --batch --yes --trust-model always --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "$file"
else
  pg_dump --format=custom --compress=9 --no-owner --dbname="$DB_NAME" --file="$file"
fi

( cd "$out" && sha256sum "$(basename "$file")" > "$(basename "$file").sha256" )
echo "backup: $file ($(du -h "$file" | cut -f1))"

if [ -n "${BACKUP_KEEP_DAYS:-}" ]; then
  find "$out" -maxdepth 1 -type f \( -name "${DB_NAME}-*.dump" -o -name "${DB_NAME}-*.dump.gpg" -o -name "${DB_NAME}-*.sha256" \) \
    -mtime +"$BACKUP_KEEP_DAYS" -print -delete
fi
