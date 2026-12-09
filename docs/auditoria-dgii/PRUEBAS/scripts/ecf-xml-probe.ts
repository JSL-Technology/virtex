import 'reflect-metadata';
import { EcfXmlBuilderService, EcfBuildContext } from '../../../../apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service';
const b = new EcfXmlBuilderService();
const base: EcfBuildContext = {
  tipoECF: '31', eNCF: 'E310000000001', fechaVencimientoSecuencia: '31-12-2027',
  tipoIngresos: '01', tipoPago: '1', formasPago: [{ forma: '01', monto: 1180 }],
  fechaEmision: '09-12-2026', fechaHoraFirma: '09-12-2026 10:00:00',
  emisor: { rnc: '101000001', razonSocial: 'EMISOR DE PRUEBA SRL', correo: 'a@b.do', municipio: '010101', provincia: '010000', direccion: 'Calle 1' },
  comprador: { rnc: '131000002', razonSocial: 'COMPRADOR DE PRUEBA SRL' },
  items: [{ nombre: 'Servicio', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 1000, descuentoMonto: 0, itbisTasa: 0.18, montoImpuestoSelectivo: 0 }],
};
const out: Record<string,string> = {};
out.E31 = b.build(base);
out.E31_descuento_isc = b.build({ ...base, items: [{ ...base.items[0], descuentoMonto: 50, montoImpuestoSelectivo: 10 }] });
out.E31_credito = b.build({ ...base, tipoPago: '2', formasPago: [{ forma: '04', monto: 1180 }], fechaLimitePago: '08-01-2027', terminoPago: '30 días' });
out.E32 = b.build({ ...base, tipoECF: '32', eNCF: 'E320000000001', comprador: undefined });
out.E34 = b.build({ ...base, tipoECF: '34', eNCF: 'E340000000001', fechaVencimientoSecuencia: undefined, modifica: { eNCFModificado: 'E310000000001', fechaEmisionModificado: '01-12-2026', codigoModificacion: '3' } });
for (const [k, v] of Object.entries(out)) console.log(`=== ${k}\n${v}\n`);
