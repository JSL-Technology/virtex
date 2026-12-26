#!/usr/bin/env bash
# Proves a backup restores (audit 2026-12-12, H-07): an untested backup is a hope, not a backup.
#
#   tools/db/restore-test.sh <dump-file>
#
# Checks the dump's sha256, restores it into a scratch database on the same server, and asks of the
# restored copy what a recovery needs: every migration recorded, the row-level security and the
# fiscal-retention guards in place, and the same number of fiscal records as the source. The scratch
# database is dropped at the end, whatever happened.
set -euo pipefail

dump="${1:?usage: restore-test.sh <dump-file>}"
: "${DB_NAME:?DB_NAME is required}"
export PGHOST="${DB_HOST:-localhost}" PGPORT="${DB_PORT:-5432}" PGUSER="${DB_USERNAME:-postgres}"
[ -n "${DB_PASSWORD:-}" ] && export PGPASSWORD="$DB_PASSWORD"

if [ -f "$dump.sha256" ]; then
  ( cd "$(dirname "$dump")" && sha256sum -c "$(basename "$dump").sha256" )
fi

# A restore is only supported with the server's own major version of pg_restore: a newer one emits
# settings the older server does not know (e.g. transaction_timeout, PostgreSQL 17+).
client_major="$(pg_restore --version | sed -E 's/.* ([0-9]+)(\.[0-9]+)*.*/\1/')"
server_major="$(psql -At -d "$DB_NAME" -c 'SHOW server_version_num' | cut -c1-2)"
if [ "$client_major" != "$server_major" ]; then
  echo "pg_restore ${client_major} no corresponde al servidor PostgreSQL ${server_major}: usa el cliente de la misma versión." >&2
  exit 2
fi

scratch="${DB_NAME}_restore_test_$$"
cleanup() { dropdb --if-exists "$scratch" >/dev/null 2>&1 || true; }
trap cleanup EXIT

createdb "$scratch"
# `--enable-row-security` lets an owner that is no superuser restore too (see backup.sh), and
# `--no-comments` leaves alone the ones on extensions, which only their own owner may write.
psql -q -d "$scratch" -c 'CREATE EXTENSION IF NOT EXISTS vector' >/dev/null 2>&1 || true
if [[ "$dump" == *.gpg ]]; then
  gpg --batch --decrypt "$dump" | pg_restore --no-owner --no-comments --enable-row-security --exit-on-error --dbname="$scratch"
else
  pg_restore --no-owner --no-comments --enable-row-security --exit-on-error --dbname="$scratch" "$dump"
fi

q() { psql -At -d "$1" -c "$2"; }
fail=0
check() {
  local name="$1" source="$2" restored="$3"
  if [ "$source" = "$restored" ]; then echo "  ✓ $name: $restored"; else echo "  ✗ $name: source $source, restored $restored"; fail=1; fi
}

echo "restore-test: $dump → $scratch"
check "migrations" "$(q "$DB_NAME" 'SELECT count(*) FROM migrations')" "$(q "$scratch" 'SELECT count(*) FROM migrations')"
check "invoices with a fiscal number" \
  "$(q "$DB_NAME" 'SELECT count(*) FROM invoices WHERE fiscal_number IS NOT NULL')" \
  "$(q "$scratch" 'SELECT count(*) FROM invoices WHERE fiscal_number IS NOT NULL')"
check "fiscal submissions" "$(q "$DB_NAME" 'SELECT count(*) FROM fiscal_submissions')" "$(q "$scratch" 'SELECT count(*) FROM fiscal_submissions')"
check "journal entries" "$(q "$DB_NAME" 'SELECT count(*) FROM journal_entries')" "$(q "$scratch" 'SELECT count(*) FROM journal_entries')"
check "tables under row-level security" \
  "$(q "$DB_NAME" "SELECT count(*) FROM pg_class WHERE relkind = 'r' AND relrowsecurity")" \
  "$(q "$scratch" "SELECT count(*) FROM pg_class WHERE relkind = 'r' AND relrowsecurity")"
check "fiscal-retention guards" \
  "$(q "$DB_NAME" "SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'trg_%_fiscal_retention'")" \
  "$(q "$scratch" "SELECT count(*) FROM pg_trigger WHERE tgname LIKE 'trg_%_fiscal_retention'")"

if [ "$fail" -ne 0 ]; then echo "restore-test: FAILED"; exit 1; fi
echo "restore-test: OK"
