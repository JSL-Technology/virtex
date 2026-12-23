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

# An owner that is no superuser, as a managed PostgreSQL gives, is subject to the row-level policies,
# and pg_dump refuses to dump unless told to go through them. That is the whole of each table only
# where the owner's own policy says so: a dump missing rows would look like a good one.
through_policies=()
if [ "$(psql -XAt -d "$DB_NAME" -c 'SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user')" = f ]; then
  hidden="$(psql -XAt -d "$DB_NAME" -c "
    SELECT count(*) FROM pg_class c WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
       AND NOT (pg_get_userbyid(c.relowner) = current_user AND (NOT c.relforcerowsecurity OR EXISTS (
         SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'schema_owner' AND p.polroles = ARRAY[c.relowner])))")"
  if [ "$hidden" != 0 ]; then
    echo "backup: $PGUSER does not see every row of $hidden table(s): back up as the owner of the schema, with its migrations run" >&2
    exit 1
  fi
  through_policies=(--enable-row-security)
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$out/${DB_NAME}-${stamp}.dump"

if [ -n "${BACKUP_GPG_RECIPIENT:-}" ]; then
  file="$file.gpg"
  pg_dump --format=custom --compress=9 "${through_policies[@]}" --dbname="$DB_NAME" \
    | gpg --batch --yes --trust-model always --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "$file"
else
  pg_dump --format=custom --compress=9 "${through_policies[@]}" --dbname="$DB_NAME" --file="$file"
fi

( cd "$out" && sha256sum "$(basename "$file")" > "$(basename "$file").sha256" )
echo "backup: $file ($(du -h "$file" | cut -f1))"

if [ -n "${BACKUP_KEEP_DAYS:-}" ]; then
  find "$out" -maxdepth 1 -type f \( -name "${DB_NAME}-*.dump" -o -name "${DB_NAME}-*.dump.gpg" -o -name "${DB_NAME}-*.sha256" \) \
    -mtime +"$BACKUP_KEEP_DAYS" -print -delete
fi
