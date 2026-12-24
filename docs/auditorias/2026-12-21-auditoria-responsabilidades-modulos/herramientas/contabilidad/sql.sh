#!/usr/bin/env bash
# Consulta de solo lectura a la base QA. Uso: sql.sh "SELECT …"
# Toma la conexión de DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD y DB_NAME.
export PGPASSWORD="$DB_PASSWORD" PGOPTIONS='-c default_transaction_read_only=on'
exec psql -h "${DB_HOST:-localhost}" -p "${DB_PORT:-5432}" -U "$DB_USERNAME" -d "${DB_DATABASE:-${DB_NAME:-virtex_ci}}" -X -q -P pager=off "$@"
