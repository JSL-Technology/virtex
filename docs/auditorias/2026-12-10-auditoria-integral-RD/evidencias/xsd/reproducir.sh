#!/usr/bin/env bash
# Reproduce la prueba de la auditoría 2026-12-10: genera e-CF con el constructor REAL del producto
# (EcfXmlBuilderService) y la anulación/aprobación con DgiiEventXmlBuilder, y los valida con xmllint
# contra los XSD oficiales de la DGII que el propio repositorio conserva en docs/fiscal/.
#
# Requisitos: npm ci hecho, xmllint (libxml2-utils). Uso: bash reproducir.sh  (desde la raíz del repo)
set -euo pipefail
ROOT=$(git rev-parse --show-toplevel)
OUT=$(mktemp -d)
SPEC="$ROOT/apps/backend/api/src/app/einvoicing/regimes/do/zz-auditoria-xsd.spec.ts"
XSD="$ROOT/docs/fiscal/do-republica-dominicana/05-xsd"
trap 'rm -f "$SPEC"' EXIT

cat > "$SPEC" <<EOF
import { EcfXmlBuilderService, EcfBuildContext } from './ecf-xml-builder.service';
import { DgiiEventXmlBuilder } from './dgii-event-xml.builder';
import * as fs from 'fs';
const OUT = '$OUT';
const b = new EcfXmlBuilderService();
const base = (o: Partial<EcfBuildContext> = {}): EcfBuildContext => ({
  tipoECF: '31', eNCF: 'E310000000001', fechaVencimientoSecuencia: '31-12-2027',
  tipoIngresos: '01', tipoPago: '1', formasPago: [{ forma: '01', monto: 1180 }],
  fechaEmision: '31-08-2026', fechaHoraFirma: '31-08-2026 10:15:00',
  emisor: { rnc: '131190317', razonSocial: 'ACME SRL', direccion: 'Av. 27 de Febrero 100', municipio: '010101', provincia: '010000', correo: 'a@b.com', numeroFacturaInterna: 'INV-1' },
  comprador: { rnc: '101234563', razonSocial: 'Cliente SRL' },
  items: [{ nombre: 'Mercancia', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18 }],
  ...o,
});
const mod = { eNCFModificado: 'E310000000001', fechaEmisionModificado: '30-08-2026', codigoModificacion: '3' };
it('genera', () => {
  const cases: Record<string, EcfBuildContext> = {
    '31': base(),
    '32': base({ tipoECF: '32', eNCF: 'E320000000001', comprador: undefined }),
    '33': base({ tipoECF: '33', eNCF: 'E330000000001', modifica: mod }),
    '34': base({ tipoECF: '34', eNCF: 'E340000000001', modifica: mod }),
    '41': base({ tipoECF: '41', eNCF: 'E410000000001' }),
    '43': base({ tipoECF: '43', eNCF: 'E430000000001', comprador: undefined }),
    '44': base({ tipoECF: '44', eNCF: 'E440000000001' }),
    '45': base({ tipoECF: '45', eNCF: 'E450000000001' }),
    '46': base({ tipoECF: '46', eNCF: 'E460000000001', comprador: { identificadorExtranjero: 'P1234567', razonSocial: 'Foreign Inc' } }),
    '47': base({ tipoECF: '47', eNCF: 'E470000000001', comprador: { identificadorExtranjero: 'P1234567', razonSocial: 'Foreign Inc' } }),
  };
  for (const [k, c] of Object.entries(cases)) fs.writeFileSync(OUT + '/ecf-' + k + '.xml', b.build(c));
  const ev = new DgiiEventXmlBuilder();
  fs.writeFileSync(OUT + '/anecf.xml', ev.buildSequenceVoid({ rnc: '131190317', fechaHoraAnulacion: '31-08-2026 10:15:00', ranges: [{ tipoECF: '31', desde: 'E310000000010', hasta: 'E310000000020' }] } as never));
});
EOF

(cd "$ROOT" && npx jest -c apps/backend/api/jest.config.cts "$SPEC" >/dev/null 2>&1)

# Dos XSD oficiales tienen defectos que libxml2 no acepta; se corrigen SOLO esos defectos en copias temporales.
sed 's/name=" IndicadorServicioTodoIncluidoType"/name="IndicadorServicioTodoIncluidoType"/' "$XSD/e-CF 31 v.1.0.xsd" > "$OUT/e31.xsd"

for f in "$OUT"/ecf-*.xml; do
  t=$(basename "$f" | sed -E 's/ecf-([0-9]+).*/\1/')
  s="$XSD/e-CF $t v.1.0.xsd"; [ "$t" = 31 ] && s="$OUT/e31.xsd"
  echo "== e-CF $t"; xmllint --noout --schema "$s" "$f" 2>&1 | sed 's/^.*validity error : //' || true
done
echo "== ANECF"; xmllint --noout --schema "$XSD/ANECF v.1.0.xsd" "$OUT/anecf.xml" 2>&1 | sed 's/^.*validity error : //' || true
