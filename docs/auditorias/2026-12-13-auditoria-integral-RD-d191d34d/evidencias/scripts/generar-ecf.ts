// Uso (desde la raíz del repo): openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 30 -subj "/CN=PRUEBA" en <dir>, luego
// TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json npx ts-node -r tsconfig-paths/register <este-fichero> <dir>
import { readFileSync, writeFileSync } from 'fs';
import { EcfXmlBuilderService, EcfBuildContext } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service';
import { EcfSignerService } from '../../../../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';
const D = process.argv[2];
const cert = { privateKeyPem: readFileSync(D + '/key.pem', 'utf8'), certificatePem: readFileSync(D + '/cert.pem', 'utf8') } as any;
const b = new EcfXmlBuilderService(); const s = new EcfSignerService();
const emisor = { rnc: '130000001', razonSocial: 'Ferretería Ñandú & Hijos, S.R.L.', direccion: 'C/ Duarte #45, Santiago', municipio: '250101', provincia: '250000', telefono: '829-555-1234', correo: 'fe@nandu.com.do', numeroFacturaInterna: 'INV-2026-00077' };
const comp = { rnc: '40212345678', razonSocial: 'José "Pepe" Martínez', correo: 'pepe@x.com', direccion: 'Av. 27 de Febrero' };
const it = (o: any = {}) => ({ nombre: 'Tornillo galvanizado 3/8" x 2"', indicadorBienoServicio: '1', cantidad: 3.333, precioUnitario: 17.35, itbisTasa: 0.18, ...o });
const base = (o: Partial<EcfBuildContext>): EcfBuildContext => ({ tipoECF: '31', eNCF: 'E310000012345', fechaVencimientoSecuencia: '31-12-2027', tipoIngresos: '01', tipoPago: '2', fechaLimitePago: '15-01-2027', fechaEmision: '10-12-2026', fechaHoraFirma: '10-12-2026 21:59:59', emisor, comprador: comp, items: [it(), it({ nombre: 'Servicio de corte', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 250, itbisTasa: 0.16 }), it({ nombre: 'Libro', cantidad: 2, precioUnitario: 499.99, itbisTasa: 0, exento: true })], ...o } as EcfBuildContext);
const mod = { eNCFModificado: 'E310000012300', fechaEmisionModificado: '01-10-2026', codigoModificacion: '3', razonModificacion: 'Corrección de precio' };
const cases: Record<string, EcfBuildContext> = {
  '31': base({}),
  '31usd': base({ otraMoneda: { tipoMoneda: 'USD', tipoCambio: 60.1234 } }),
  '32': base({ tipoECF: '32', eNCF: 'E320000000999', fechaVencimientoSecuencia: undefined, tipoPago: '1', fechaLimitePago: undefined, formasPago: [{ forma: '1', monto: 100 }], comprador: undefined }),
  '33': base({ tipoECF: '33', eNCF: 'E330000000005', modifica: mod }),
  '34': base({ tipoECF: '34', eNCF: 'E340000000005', fechaVencimientoSecuencia: undefined, modifica: mod }),
  '41': base({ tipoECF: '41', eNCF: 'E410000000005', items: [it({ indicadorBienoServicio: '2', nombre: 'Servicio de fumigación', cantidad: 1, precioUnitario: 5000 })], itbisRetenido: 900, isrRetenido: 500 }),
  '43': base({ tipoECF: '43', eNCF: 'E430000000005', comprador: undefined, items: [it({ itbisTasa: 0, exento: true, nombre: 'Peaje' })] }),
  '44': base({ tipoECF: '44', eNCF: 'E440000000005', items: [it({ itbisTasa: 0, exento: true })] }),
  '45': base({ tipoECF: '45', eNCF: 'E450000000005' }),
  '46': base({ tipoECF: '46', eNCF: 'E460000000005', comprador: { identificadorExtranjero: 'US-998877', razonSocial: 'ACME Corp' }, items: [it({ itbisTasa: 0 })], otraMoneda: { tipoMoneda: 'USD', tipoCambio: 60.5 } }),
  '47': base({ tipoECF: '47', eNCF: 'E470000000005', comprador: { identificadorExtranjero: 'ES-B12345678', razonSocial: 'Software SL' }, items: [it({ indicadorBienoServicio: '2', itbisTasa: 0, exento: true, nombre: 'Licencia' , cantidad:1, precioUnitario: 1000})], isrRetenido: 270 }),
};
// fix 32 payment total
cases['32'].formasPago = [{ forma: '1', monto: b.montoTotal(cases['32']) }];
for (const [k, ctx] of Object.entries(cases)) {
  try { const x = b.build(ctx); const signed = s.sign(x, cert, 'ECF'); writeFileSync(`${D}/E${k}.xml`, signed); console.log(k, 'OK total', b.montoTotal(ctx), 'cod', s.securityCode(signed), 'verify', s.verify(signed)); }
  catch (e: any) { console.log(k, 'ERROR', e.message); }
}
try { const r = b.buildRfce(cases['32'], 'AbC123'); writeFileSync(`${D}/RFCE.xml`, s.sign(r, cert, 'RFCE')); console.log('RFCE OK'); } catch (e: any) { console.log('RFCE ERROR', e.message); }
