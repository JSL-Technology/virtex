#!/usr/bin/env bash
# Seguimiento Fase 1 (C-01, C-02): genera los e-CF de los diez tipos con el constructor del producto
# (los casos de ecf-xsd-conformance.spec.ts) y los valida con el xmllint NATIVO de libxml2 contra los
# XSD oficiales de docs/fiscal/do-republica-dominicana/05-xsd — independiente del validador wasm
# que el producto usa en su pipeline.
#
# Requisitos: npm ci, xmllint (libxml2-utils). Uso, desde la raíz del repo: bash <esta ruta>
set -euo pipefail
ROOT=$(git rev-parse --show-toplevel)
HERE="$ROOT/docs/auditorias/2026-12-10-auditoria-integral-RD/seguimiento/fase-1"
XSD="$ROOT/docs/fiscal/do-republica-dominicana/05-xsd"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
rm -rf "$HERE/xml"; mkdir -p "$HERE/xml"

(cd "$ROOT" && ECF_XSD_DUMP_DIR="$HERE/xml" npx jest -c apps/backend/api/jest.config.cts \
  apps/backend/api/src/app/einvoicing/regimes/do/ecf-xsd-conformance.spec.ts >/dev/null 2>&1)

# El XSD oficial del e-CF 31 nombra un tipo con un espacio inicial, que libxml2 no compila; se corrige
# SOLO ese defecto en una copia temporal (el producto aplica la misma corrección en memoria).
sed 's/name=" IndicadorServicioTodoIncluidoType"/name="IndicadorServicioTodoIncluidoType"/' "$XSD/e-CF 31 v.1.0.xsd" > "$TMP/e31.xsd"

{
  echo "# xmllint $(xmllint --version 2>&1 | head -1 | sed 's/^xmllint: //') — $(date -u +%Y-%m-%dT%H:%MZ)"
  # Solo los e-CF (`NN-….xml`): el volcado incluye ahora los RFCE (`rfce-….xml`), que tienen su propio
  # XSD y se validan con el script de la re-auditoría del 12-12-2026 (H-10):
  # docs/auditorias/2026-12-12-reauditoria-integral-RD/evidencias/reproducir.sh
  for f in "$HERE"/xml/[0-9][0-9]*.xml; do
    t=$(basename "$f" | cut -c1-2)
    s="$XSD/e-CF $t v.1.0.xsd"; [ "$t" = 31 ] && s="$TMP/e31.xsd"
    xmllint --noout --schema "$s" "$f" 2>&1 | sed "s#$ROOT/##"
  done
} | tee "$HERE/resultado-validacion.txt"
