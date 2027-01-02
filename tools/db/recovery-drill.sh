#!/usr/bin/env bash
# Rehearses losing the database, and measures it (audit 2026-12-18, R-14).
#
#   tools/db/recovery-drill.sh [output-dir]        # default: ./tmp/recovery-drill
#
# On a PostgreSQL of its own, with the product selling in it:
#   1. a base backup is taken while tills sell, and the write-ahead log is archived every
#      ARCHIVE_SECONDS (default 10);
#   2. somebody updates every customer of every company by mistake;
#   3. the server is killed and its disk lost, in the middle of a sale and just before the next
#      archive, which is when most is lost;
#   4. the database is recovered from the backup and the archive, the fiscal numbers that may be out
#      are set aside (tools/db/after-recovery.ts), and the API starts on it;
#   5. a second recovery stops right before the mistake.
#
# It writes the record of the drill (`acta.md`, `acta.json`) with what was lost (RPO: from the last
# write the server confirmed to the last one recovered) and how long it took (RTO: from the disaster
# to the API ready), and fails if either is past its target or anything recovered is not right.
#
# What it proves is the procedure and the product, on this machine. Not the provider's own recovery,
# nor how long a database the size of production takes: that is the quarterly drill of each cell, in
# docs/operacion/recuperacion-ante-desastres.md.
#
# Needs PostgreSQL 16 binaries (PG_BIN), Redis, and `npm ci`. Touches no other database.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$(mkdir -p "${1:-$root/tmp/recovery-drill}" && cd "${1:-$root/tmp/recovery-drill}" && pwd)"
archive_seconds="${ARCHIVE_SECONDS:-10}"
rpo_target="${RPO_TARGET_SECONDS:-300}"
rto_target="${RTO_TARGET_SECONDS:-3600}"
bin="${PG_BIN:-$(ls -d /usr/lib/postgresql/16/bin 2>/dev/null || pg_config --bindir)}"
# The path of a Unix socket has a limit of about a hundred characters: a short directory of its own.
work="$(mktemp -d "${TMPDIR:-/tmp}/drill.XXXXXX")"
cd "$root"

# PostgreSQL refuses to run as root.
as_postgres() { if [ "$(id -u)" = 0 ]; then (cd "$work" && exec setpriv --reuid=postgres --regid=postgres --init-groups "$@"); else "$@"; fi; }
[ "$(id -u)" != 0 ] || chown postgres "$work"

jobs_started=()
cleanup() {
  for pid in "${jobs_started[@]}"; do kill -9 -- "-$pid" 2>/dev/null || true; done
  for data in "$work"/*/postmaster.pid; do
    [ ! -f "$data" ] || as_postgres "$bin/pg_ctl" -D "$(dirname "$data")" -m immediate stop >/dev/null 2>&1 || true
  done
  rm -rf "$work"
}
trap cleanup EXIT

now() { date +%s.%N; }
since() { awk -v a="$1" -v b="${2:-$(now)}" 'BEGIN { printf "%.1f", b - a }'; }
say() { printf '%s  %s\n' "$(date -u +%H:%M:%S)" "$1"; }
free_port() { node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }

checks=(); failed=0
check() { # check <what> <expected> <found>
  if [ "$2" = "$3" ]; then checks+=("ok|$1|$3"); else checks+=("no|$1|$3 (se esperaba $2)"); failed=1; fi
  say "$([ "$2" = "$3" ] && echo ✓ || echo ✗) $1: $3"
}
within() { # within <what> <measured> <limit>
  if awk -v m="$2" -v l="$3" 'BEGIN { exit !(m <= l) }'; then checks+=("ok|$1 ≤ $3 s|$2 s"); say "✓ $1: $2 s"; else checks+=("no|$1 ≤ $3 s|$2 s"); failed=1; say "✗ $1: $2 s, por encima de $3 s"; fi
}
expect() { # expect <what> <command…>: a probe of the product
  local log="$out/$(tr ' ' '-' <<<"$1").log"
  if "${@:2}" >"$log" 2>&1 </dev/null; then checks+=("ok|$1|sí"); say "✓ $1"; else checks+=("no|$1|no: $(basename "$log")"); failed=1; say "✗ $1"; tail -15 "$log"; fi
}

server() { # server <data dir> <port>: start one that keeps its files to itself
  as_postgres "$bin/pg_ctl" -D "$1" -l "$1.log" -w -t 300 \
    -o "-p $2 -c listen_addresses=127.0.0.1 -c unix_socket_directories='$work' -c max_connections=200" start >/dev/null || { tail -20 "$1.log"; return 1; }
}
sql() { psql -X -q -At -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$DB_PORT" -U postgres -d "${DB:-virtex}" -c "$1" </dev/null; }
recover() { # recover <data dir> <port> <recovery setting…>
  as_postgres cp -R "$work/base" "$1"
  as_postgres chmod 700 "$1"
  { echo "restore_command = 'cp $work/archive/%f %p'"; echo "recovery_target_action = 'promote'"; echo "archive_mode = off"; printf '%s\n' "${@:3}"; } |
    as_postgres tee -a "$1/postgresql.auto.conf" >/dev/null
  as_postgres touch "$1/recovery.signal"
  server "$1" "$2"
  until [ "$(DB_PORT="$2" DB=postgres sql 'SELECT pg_is_in_recovery()')" = f ]; do sleep 0.2; done
}

# ── The server, and the product selling in it ────────────────────────────────────────────────
# The schema belongs to a role as a managed provider gives it: it may create roles and databases, and
# is no superuser, nor above the row-level policies.
owner=virtex_owner
export PATH="$bin:$PATH"
export NODE_ENV=test DB_HOST=127.0.0.1 DB_NAME=virtex DB_SSL=false REDIS_NAMESPACE="drill-$$" APP_DB_PASSWORD=drill-app-password
export DB_MIGRATION_USERNAME=$owner DB_MIGRATION_PASSWORD=drill DB_USERNAME=virtex_app DB_PASSWORD=drill-app-password
DB_PORT="$(free_port)"; export DB_PORT

say "PostgreSQL $("$bin/postgres" --version | awk '{print $3}'), archivado cada ${archive_seconds} s"
as_postgres "$bin/initdb" -D "$work/primary" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
as_postgres mkdir "$work/archive"
as_postgres tee -a "$work/primary/postgresql.auto.conf" >/dev/null <<EOF
wal_level = replica
archive_mode = on
archive_timeout = ${archive_seconds}
archive_command = 'test ! -f $work/archive/%f && cp %p $work/archive/%f.part && mv $work/archive/%f.part $work/archive/%f'
EOF
# The API's role enters with its password, as in a real server; the rest of the drill, without one.
{ echo 'host all virtex_app 127.0.0.1/32 scram-sha-256'; as_postgres cat "$work/primary/pg_hba.conf"; } | as_postgres tee "$work/pg_hba.conf" >/dev/null
as_postgres mv "$work/pg_hba.conf" "$work/primary/pg_hba.conf"
server "$work/primary" "$DB_PORT"
DB=postgres sql "CREATE ROLE $owner LOGIN CREATEDB CREATEROLE NOSUPERUSER NOBYPASSRLS" >/dev/null
# A provider lets the owner create this one. A PostgreSQL of one's own keeps it for a superuser, so
# every database made from here on is born with it.
[ -z "$(DB=postgres sql "SELECT 1 FROM pg_available_extensions WHERE name = 'vector'")" ] || DB=template1 sql 'CREATE EXTENSION vector' >/dev/null
DB=postgres sql "CREATE DATABASE virtex OWNER $owner" >/dev/null
npm run -s db:deploy >"$out/migrate.log" 2>&1 </dev/null || { tail -20 "$out/migrate.log"; exit 1; }
sql "SET ROLE $owner; CREATE SCHEMA drill; CREATE TABLE drill.heartbeat (at timestamptz PRIMARY KEY)" >/dev/null
say "esquema migrado"

# A write four times a second. Its line is written once the server confirmed it: that is what a
# customer was told is done.
setsid bash -c "yes \"INSERT INTO drill.heartbeat VALUES (clock_timestamp()) RETURNING at\" | while read -r statement; do echo \"\$statement;\"; sleep 0.25; done |
  psql -X -q -At -h 127.0.0.1 -p $DB_PORT -U postgres -d virtex" >"$out/heartbeat.txt" 2>/dev/null &
jobs_started+=($!); disown
# The probes seed companies of their own, which only the owner may; the API runs as itself below.
as_owner() { DB_USERNAME=$owner "$@"; }
LOAD_REQUESTS=100000 LOAD_CONCURRENCY=4 LOAD_TERMINALS=1 DB_USERNAME=$owner setsid npm run -s verify:load >"$out/load.log" 2>&1 </dev/null &
selling=$!
jobs_started+=("$selling"); disown
sales() { sql 'SELECT count(*) FROM pos_sales'; }
until [ "$(sales)" -ge 20 ] || ! kill -0 "$selling" 2>/dev/null; do sleep 0.5; done
[ "$(sales)" -ge 20 ] || { say "✗ no se vendió nada"; tail -30 "$out/load.log"; exit 1; }

say "las cajas venden ($(sales) ventas): copia base"
as_postgres "$bin/pg_basebackup" -h 127.0.0.1 -p "$DB_PORT" -U postgres -D "$work/base" --wal-method=none --checkpoint=fast --no-password 2>/dev/null
as_postgres "$bin/pg_verifybackup" --no-parse-wal "$work/base" >/dev/null
sleep 3

# ── The mistake, and the disaster ────────────────────────────────────────────────────────────
customers="$(sql 'SELECT count(*) FROM customers')"
before_mistake="$(sql 'SELECT clock_timestamp()')"
sleep 1
sql "UPDATE customers SET \"companyName\" = 'MISTAKE'" >/dev/null
say "error humano: $customers cliente(s) renombrados"
# The worst moment to lose the disk: just before the next archive, with all since the last one on it.
archived() { sql 'SELECT archived_count FROM pg_stat_archiver'; }
seen="$(archived)"
until [ "$(archived)" -gt "$seen" ]; do sleep 0.2; done
sleep "$(awk -v s="$archive_seconds" 'BEGIN { print s * 0.8 }')"
rls="SELECT count(*) FROM pg_class WHERE relkind = 'r' AND relrowsecurity AND relforcerowsecurity"
guards="SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D'"
rls_before="$(sql "$rls")"; guards_before="$(sql "$guards")"
drawn="SELECT coalesce(json_object_agg(id, current_sequence), '{}') FROM fiscal_document_ranges"
sold="$(sales)"; numbers="$(sql "$drawn")"; size="$(sql "SELECT pg_size_pretty(pg_database_size('virtex'))")"

kill -9 "$(head -1 "$work/primary/postmaster.pid")"
disaster="$(now)"
for pid in "${jobs_started[@]}"; do kill -9 -- "-$pid" 2>/dev/null || true; done
jobs_started=()
rm -rf "$work/primary"
last_confirmed="$(grep -E '^[0-9]{4}-' "$out/heartbeat.txt" | tail -1)"
say "servidor y disco destruidos, con $sold ventas (última escritura confirmada: $last_confirmed)"

# ── Recovery ─────────────────────────────────────────────────────────────────────────────────
DB_PORT="$(free_port)"; export DB_PORT
recover "$work/recovered" "$DB_PORT" "recovery_target_timeline = 'latest'"
recovered_at="$(now)"
last_recovered="$(sql 'SELECT max(at) FROM drill.heartbeat')"
say "base recuperada hasta $last_recovered, con $(sales) ventas"

iso() { date -u -d "$1" +%Y-%m-%dT%H:%M:%S.%6NZ; }
expect "números fiscales apartados" npm run -s db:after-recovery -- --restored-to "$(iso "$last_recovered")" --lost-until "$(iso "@$disaster")"
# After an attack, whoever read the old passwords must not enter the new server with them.
expect "contraseñas de los roles cambiadas" env APP_DB_PASSWORD=drill-after-recovery npm run -s db:role-passwords
expect "la contraseña anterior ya no entra" bash -c "! PGPASSWORD=drill-app-password psql -X -w -h 127.0.0.1 -p $DB_PORT -U virtex_app -d virtex -c 'SELECT 1'"
export DB_PASSWORD=drill-after-recovery
expect "la API arranca" npm run -s verify:boot
ready="$(now)"

recovered_sales="$(sales)"
rpo="$(since "$(date -d "$last_recovered" +%s.%N)" "$(date -d "$last_confirmed" +%s.%N)")"
rto="$(since "$disaster" "$ready")"
within "RPO" "$rpo" "$rpo_target"
within "RTO" "$rto" "$rto_target"

# ── What was recovered is right ──────────────────────────────────────────────────────────────
check "tablas con aislamiento por empresa" "$rls_before" "$(sql "$rls")"
check "protecciones de la base activas" "$guards_before" "$(sql "$guards")"
check "números fiscales repetidos" 0 "$(sql 'SELECT count(*) FROM (SELECT 1 FROM pos_sales WHERE fiscal_number IS NOT NULL GROUP BY organization_id, fiscal_number HAVING count(*) > 1) d')"
check "números de ventas perdidas que se volverían a emitir" 0 "$(sql "SELECT count(*) FROM fiscal_document_ranges r JOIN json_each_text('$numbers') used ON used.key = r.id::text WHERE used.value::bigint > r.current_sequence")"
check "rangos por detrás de un número usado" 0 "$(sql "SELECT count(*) FROM fiscal_document_ranges r WHERE EXISTS (SELECT 1 FROM pos_sales s WHERE s.organization_id = r.organization_id AND s.fiscal_document_type = r.document_type AND coalesce(s.fiscal_series, '') = r.series AND s.fiscal_sequence > r.current_sequence)")"
check "asientos que no cuadran" 0 "$(sql 'SELECT count(*) FROM (SELECT 1 FROM journal_entry_lines GROUP BY journal_entry_id HAVING sum(debit) <> sum(credit)) d')"

# The rest runs at once: each on what it needs, none on another's.
# (Its extension is a superuser's, so it goes away again before the owner makes a copy.)
corrupt() { as_postgres "$bin/pg_amcheck" -h 127.0.0.1 -p "$DB_PORT" -U postgres -d virtex --install-missing --heapallindexed --no-strict-names && sql 'DROP EXTENSION amcheck'; }
port2="$(free_port)"
(recover "$work/earlier" "$port2" "recovery_target_time = '$before_mistake'" "recovery_target_inclusive = on"
  DB_PORT="$port2" sql "SELECT count(*) || ' ' || count(*) FILTER (WHERE \"companyName\" = 'MISTAKE') FROM customers") >"$out/antes-del-error.txt" 2>&1 &
earlier=$!
expect "páginas e índices íntegros" corrupt
logical_copy() { rm -rf "$work/copy"; tools/db/backup.sh "$work/copy" && tools/db/restore-test.sh "$work"/copy/*.dump; }
expect "una copia lógica de lo recuperado se restaura" as_owner logical_copy
expect "se vuelve a facturar" as_owner npm run -s verify:invoicing
wait "$earlier" || true
check "clientes un instante antes del error, y renombrados" "$customers 0" "$(tail -1 "$out/antes-del-error.txt")"

# ── The record ───────────────────────────────────────────────────────────────────────────────
result="$([ "$failed" = 0 ] && echo superado || echo 'NO superado')"
commit="$(git rev-parse --short HEAD 2>/dev/null || echo —)"
{
  echo "# Acta del simulacro de recuperación"
  echo
  echo "**Resultado: $result.** $(date -u +'%Y-%m-%d %H:%M UTC'), commit \`$commit\`."
  echo
  echo "| Medida | Valor | Objetivo |"
  echo "|---|---|---|"
  echo "| RPO: escrituras confirmadas que se perdieron | $rpo s | ≤ $rpo_target s |"
  echo "| RTO: del desastre a la API lista | $rto s | ≤ $rto_target s |"
  echo "| de ello, recuperar la base | $(since "$disaster" "$recovered_at") s | — |"
  echo "| Tamaño de la base | $size | — |"
  echo "| Archivado del registro de transacciones | cada $archive_seconds s | — |"
  echo "| Ventas antes del desastre, y recuperadas | $sold, y $recovered_sales | — |"
  echo
  echo "| Comprobación | Resultado |"
  echo "|---|---|"
  for line in "${checks[@]}"; do IFS='|' read -r state what found <<<"$line"; echo "| $what | $([ "$state" = ok ] && echo ✓ || echo ✗) $found |"; done
  echo
  echo "Medido en una máquina de pruebas, con el procedimiento y el producto reales. No mide la recuperación del proveedor ni una base del tamaño de producción."
} >"$out/acta.md"
printf '{"result":"%s","at":"%s","commit":"%s","rpoSeconds":%s,"rtoSeconds":%s,"archiveSeconds":%s,"failedChecks":%s}\n' \
  "$([ "$failed" = 0 ] && echo passed || echo failed)" "$(date -u +%FT%TZ)" "$commit" "$rpo" "$rto" "$archive_seconds" "$(printf '%s\n' "${checks[@]}" | grep -c '^no' || true)" >"$out/acta.json"
echo; cat "$out/acta.md"
exit "$failed"
