#!/usr/bin/env bash
# Auditoría 2026-12-13: regenera los e-CF y RFCE con el constructor real del producto
# (casos de ecf-xsd-conformance.spec.ts) y los valida con el xmllint NATIVO contra los XSD
# oficiales archivados. Corrige en copia temporal solo los defectos de los XSD de la DGII que
# libxml2 no compila (los mismos que el producto corrige en memoria: dgii-xsd.ts).
# Uso, desde la raíz del repo, tras `npm ci`: bash docs/auditorias/2026-12-13-auditoria-preparacion-facturacion-RD-estandares/evidencias/reproducir.sh
set -euo pipefail
ROOT=$(git rev-parse --show-toplevel)
HERE="$ROOT/docs/auditorias/2026-12-13-auditoria-preparacion-facturacion-RD-estandares/evidencias"
XSD="$ROOT/docs/fiscal/do-republica-dominicana/05-xsd"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
rm -rf "$HERE/xml"; mkdir -p "$HERE/xml"
(cd "$ROOT" && ECF_XSD_DUMP_DIR="$HERE/xml" npx jest -c apps/backend/api/jest.config.cts \
  apps/backend/api/src/app/einvoicing/regimes/do/ecf-xsd-conformance.spec.ts >/dev/null 2>&1)
sed 's/name=" IndicadorServicioTodoIncluidoType"/name="IndicadorServicioTodoIncluidoType"/' "$XSD/e-CF 31 v.1.0.xsd" > "$TMP/e31.xsd"
sed -e 's/((?:19|20)\\d{2})/((19|20)\\d{2})/g' -e 's/(?:\.\[0-9\]{2})?/(.[0-9]{2})?/g' "$XSD/RFCE 32 v.1.0.xsd" > "$TMP/rfce.xsd"
{
  echo "# xmllint $(xmllint --version 2>&1 | head -1 | sed 's/^xmllint: //') — $(date -u +%Y-%m-%dT%H:%MZ) — commit $(git rev-parse --short HEAD)"
  for f in "$HERE"/xml/*.xml; do
    b=$(basename "$f")
    case "$b" in
      rfce-*) s="$TMP/rfce.xsd" ;;
      31-*)   s="$TMP/e31.xsd" ;;
      *)      s="$XSD/e-CF ${b:0:2} v.1.0.xsd" ;;
    esac
    xmllint --noout --schema "$s" "$f" 2>&1 | sed "s#$ROOT/##"
  done
} | tee "$HERE/resultado-validacion.txt"
