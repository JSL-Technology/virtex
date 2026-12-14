#!/usr/bin/env bash
# Verificación independiente de los e-CF firmados: XSD con xmllint nativo y firma con signxml.
# Uso: verificar.sh <carpeta-con-xml-firmados> <carpeta-xsd-oficial> <cert.pem>
set -euo pipefail
DIR=$1; XSD_SRC=$2; CERT=$3; T=$(mktemp -d)
cp "$XSD_SRC"/*.xsd "$T"/
# Las mismas dos correcciones que aplica el producto en memoria (defectos de los XSD publicados).
sed -i 's/name=" IndicadorServicioTodoIncluidoType"/name="IndicadorServicioTodoIncluidoType"/' "$T/e-CF 31 v.1.0.xsd"
sed -i 's/(?:/(/g' "$T/RFCE 32 v.1.0.xsd" "$T/ACECF v.1.0.xsd"
for f in "$DIR"/*.xml; do b=$(basename "$f")
  if [[ $b == rfce* ]]; then x="$T/RFCE 32 v.1.0.xsd"; else x="$T/e-CF ${b:0:2} v.1.0.xsd"; fi
  xmllint --noout --schema "$x" "$f"
done
python3 -I - "$DIR" "$CERT" <<'PY'
import sys, glob
from signxml import XMLVerifier
from lxml import etree
cert = open(sys.argv[2]).read(); n = 0
for f in sorted(glob.glob(sys.argv[1] + '/*.xml')):
    XMLVerifier().verify(etree.parse(f).getroot(), x509_cert=cert, expect_references=1); n += 1
print(f'firmas válidas: {n}')
PY
