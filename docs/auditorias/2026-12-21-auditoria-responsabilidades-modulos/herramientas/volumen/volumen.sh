#!/usr/bin/env bash
# Copia desechable de la base QA → 100 mil y 300 mil asientos → tiempos y plan de la consulta de saldos → se borra la copia.
# Toma la conexión de DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD y DB_NAME. ARRANCAR es la orden que levanta la API sobre
# la base que diga QA_DB_NAME, ejecuta lo que recibe y la apaga; sin ella se mide la API que ya esté en marcha.
AQUI="$(cd "$(dirname "$0")" && pwd)"; DATOS="${AUDITORIA_DIR:-${TMPDIR:-/tmp}/auditoria-33}/contabilidad/datos"; export PGPASSWORD="$DB_PASSWORD"; P="psql -h ${DB_HOST:-localhost} -p ${DB_PORT:-5432} -U $DB_USERNAME -X -q"; V=virtex_vol
ORG=$(python3 -I -c "import json;print(json.load(open('$DATOS/empresas.json'))['Conta33P']['organizationId'])")
$P -d postgres -c "DROP DATABASE IF EXISTS $V WITH (FORCE)" -c "CREATE DATABASE $V TEMPLATE $DB_NAME" || exit 1
export QA_DB_NAME=$V; medir() { $ARRANCAR node "$AQUI/medir.mjs" "$1"; }
medir "sin volumen"; $P -d $V -v org=$ORG -v desde=1 -v hasta=100000 -f "$AQUI/insertar.sql" && medir "100 mil asientos"
$P -d $V -v org=$ORG -v desde=100001 -v hasta=300000 -f "$AQUI/insertar.sql" && medir "300 mil asientos"
$P -d $V -c "SELECT count(*) AS lineas, pg_size_pretty(pg_total_relation_size('journal_entry_lines')+pg_total_relation_size('journal_entry_line_valuations')+pg_total_relation_size('journal_entries')) AS tamano FROM journal_entry_lines"
$P -d $V -c "EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) SELECT line.account_id, SUM(v.debit - v.credit) FROM journal_entry_lines line JOIN journal_entries entry ON entry.id=line.journal_entry_id JOIN journal_entry_line_valuations v ON v.journal_entry_line_id=line.id WHERE entry.organization_id='$ORG' AND entry.status IN ('Posted','Modified') AND v.ledger_id=(SELECT id FROM ledgers WHERE organization_id='$ORG' AND is_default) AND entry.date <= '2026-12-31' GROUP BY 1"
$P -d postgres -c "DROP DATABASE $V WITH (FORCE)" && echo "copia borrada"
