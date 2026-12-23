import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { EcfXmlBuilderService, EcfBuildContext } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service';
import { EcfSignerService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-signer.service';

const OUT = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), 'aud-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '30', '-nodes', '-subj', '/CN=AUDITORIA/serialNumber=131190316'], { stdio: 'ignore' });
const cert = { privateKeyPem: readFileSync(join(dir, 'k.pem'), 'utf8'), certificatePem: readFileSync(join(dir, 'c.pem'), 'utf8') };
writeFileSync(join(OUT, 'cert.pem'), cert.certificatePem);
const builder = new EcfXmlBuilderService();
const signer = new EcfSignerService();

const emisor = { rnc: '131190316', razonSocial: 'Auditoría Comercial & Asociados SRL', nombreComercial: 'Auditoría "Demo"', direccion: 'Av. 27 de Febrero #100', municipio: '010101', provincia: '010000', telefono: '809-555-0100', correo: 'fe@demo.do', actividadEconomica: 'Comercio al por menor', numeroFacturaInterna: 'INT-0001' };
const base = (over: Partial<EcfBuildContext>): EcfBuildContext => ({ tipoECF: '31', eNCF: 'E310000000001', fechaVencimientoSecuencia: '31-12-2027', tipoIngresos: '01', tipoPago: '1', fechaEmision: '15-11-2026', fechaHoraFirma: '15-11-2026 10:20:30', emisor, items: [], ...over } as EcfBuildContext);

const cases: Record<string, EcfBuildContext> = {
  // Mixed buckets, fractional qty, 4-decimal price, line discount, global discount, two payment forms
  'E31-mixto': base({ comprador: { rnc: '101234563', razonSocial: 'Cliente SRL' }, formasPago: [{ forma: '1', monto: 1000 }, { forma: '3', monto: 0 }],
    items: [
      { nombre: 'Queso de hoja', indicadorBienoServicio: '1', cantidad: 0.375, unidadMedida: '27', precioUnitario: 359.9912, itbisTasa: 0.18 },
      { nombre: 'Yogurt', indicadorBienoServicio: '1', cantidad: 7, precioUnitario: 45.33, descuentoMonto: 12.5, itbisTasa: 0.16 },
      { nombre: 'Libro escolar', indicadorBienoServicio: '1', cantidad: 3, precioUnitario: 599.99, itbisTasa: 0, exento: true },
      { nombre: 'Servicio técnico', indicadorBienoServicio: '2', cantidad: 1.5, precioUnitario: 1333.3333, itbisTasa: 0.18 },
    ], descuentosGlobales: [{ monto: 100, indicadorFacturacion: 1, descripcion: 'Promo' }] }),
  'E31-credito-retencion': base({ eNCF: 'E310000000002', tipoPago: '2', fechaLimitePago: '15-12-2026', terminoPago: '30 dias', comprador: { rnc: '101234563', razonSocial: 'Agente de Retención SA' },
    items: [{ nombre: 'Honorarios profesionales', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 50000, itbisTasa: 0.18 }], itbisRetenido: 2700, isrRetenido: 5000 }),
  'E31-propina-usd': base({ eNCF: 'E310000000003', comprador: { rnc: '101234563', razonSocial: 'Turismo SRL' }, otraMoneda: { tipoMoneda: 'USD', tipoCambio: 63.4521 }, formasPago: [{ forma: '3', monto: 0 }],
    items: [{ nombre: 'Cena', indicadorBienoServicio: '2', cantidad: 2, precioUnitario: 37.77, itbisTasa: 0.18 }, { nombre: 'Vino', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 41.13, itbisTasa: 0.18 }], montoPropinaLegal: 11.67 }),
  'E32-anonimo': base({ tipoECF: '32', eNCF: 'E320000000001', fechaVencimientoSecuencia: undefined, formasPago: [{ forma: '1', monto: 0 }],
    items: Array.from({ length: 25 }, (_, i) => ({ nombre: `Producto ${i + 1}`, indicadorBienoServicio: '1' as const, cantidad: 1 + (i % 3) * 0.333, precioUnitario: 12.3456 + i, itbisTasa: i % 4 === 0 ? 0 : 0.18, exento: i % 4 === 0 })) }),
  'E32-mayor-250k': base({ tipoECF: '32', eNCF: 'E320000000002', fechaVencimientoSecuencia: undefined, comprador: { rnc: '00114272360', razonSocial: 'Juan Pérez' }, formasPago: [{ forma: '2', monto: 0 }],
    items: [{ nombre: 'Nevera', indicadorBienoServicio: '1', cantidad: 4, precioUnitario: 75000, itbisTasa: 0.18 }] }),
  'E33-debito': base({ tipoECF: '33', eNCF: 'E330000000001', comprador: { rnc: '101234563', razonSocial: 'Cliente SRL' },
    items: [{ nombre: 'Intereses por mora', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 1500, itbisTasa: 0.18 }],
    modifica: { eNCFModificado: 'E310000000001', fechaEmisionModificado: '15-11-2026', codigoModificacion: '3', razonModificacion: 'Recargo por mora' } }),
  'E34-credito-45dias': base({ tipoECF: '34', eNCF: 'E340000000001', fechaVencimientoSecuencia: undefined, fechaEmision: '30-12-2026', fechaHoraFirma: '30-12-2026 08:00:00', comprador: { rnc: '101234563', razonSocial: 'Cliente SRL' },
    items: [{ nombre: 'Devolución', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18 }],
    modifica: { eNCFModificado: 'E310000000001', fechaEmisionModificado: '15-11-2026', codigoModificacion: '3', razonModificacion: 'Devolución parcial' } }),
  'E41-compras': base({ tipoECF: '41', eNCF: 'E410000000001', comprador: { rnc: '131190316', razonSocial: 'Auditoría Comercial & Asociados SRL' }, emisor: { ...emisor },
    items: [{ nombre: 'Servicio de limpieza', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 10000, itbisTasa: 0.18 }], itbisRetenido: 1800, isrRetenido: 1000 }),
  'E43-gastos-menores': base({ tipoECF: '43', eNCF: 'E430000000001', items: [{ nombre: 'Peaje', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 100, itbisTasa: 0, exento: true }] }),
  'E44-zona-franca': base({ tipoECF: '44', eNCF: 'E440000000001', comprador: { rnc: '101234563', razonSocial: 'Zona Franca SA' },
    items: [{ nombre: 'Materia prima', indicadorBienoServicio: '1', cantidad: 10, precioUnitario: 250, itbisTasa: 0, exento: true }] }),
  'E45-gobierno': base({ tipoECF: '45', eNCF: 'E450000000001', comprador: { rnc: '401007551', razonSocial: 'Ministerio X' },
    items: [{ nombre: 'Papelería', indicadorBienoServicio: '1', cantidad: 100, precioUnitario: 25.5, itbisTasa: 0.18 }] }),
  'E46-exportacion-usd': base({ tipoECF: '46', eNCF: 'E460000000001', comprador: { identificadorExtranjero: 'US-998877', razonSocial: 'Importer Inc' }, otraMoneda: { tipoMoneda: 'USD', tipoCambio: 63.1 }, formasPago: [{ forma: '2', monto: 0 }],
    items: [{ nombre: 'Cigarros premium', indicadorBienoServicio: '1', cantidad: 1000, precioUnitario: 3.35, itbisTasa: 0 }] }),
  'E47-exterior': base({ tipoECF: '47', eNCF: 'E470000000001', comprador: { identificadorExtranjero: 'ES-B12345678', razonSocial: 'Software SL' },
    items: [{ nombre: 'Licencia software', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 20000, itbisTasa: 0, exento: true }], isrRetenido: 5400 }),
};

const report: Record<string, unknown> = {};
for (const [name, ctx] of Object.entries(cases)) {
  try {
    if (ctx.formasPago) { const total = builder.montoTotal({ ...ctx, formasPago: undefined }); const forms = ctx.formasPago; const each = Math.round((total / forms.length) * 100) / 100; ctx.formasPago = forms.map((f, i) => ({ forma: f.forma, monto: i === forms.length - 1 ? Math.round((total - each * (forms.length - 1)) * 100) / 100 : each })); if (ctx.otraMoneda) { const fc = builder.declaredAmounts({ ...ctx, formasPago: undefined }).documentCurrency.montoTotal; const e2 = Math.round((fc / forms.length) * 100) / 100; ctx.formasPago = forms.map((f, i) => ({ forma: f.forma, monto: i === forms.length - 1 ? Math.round((fc - e2 * (forms.length - 1)) * 100) / 100 : e2 })); } }
    const xml = builder.build(ctx);
    const signed = signer.sign(xml, cert, 'ECF');
    writeFileSync(join(OUT, `${name}.xml`), signed);
    const code = signer.securityCode(signed);
    report[name] = { ok: true, code, selfVerify: signer.verify(signed) };
    if (name.startsWith('E32') && EcfXmlBuilderService.isConsumoSummary('32', builder.montoTotal(ctx))) {
      const rfce = signer.sign(builder.buildRfce(ctx, code), cert, 'RFCE');
      writeFileSync(join(OUT, `${name}-RFCE.xml`), rfce);
    }
  } catch (e) { report[name] = { ok: false, error: (e as Error).message }; }
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
