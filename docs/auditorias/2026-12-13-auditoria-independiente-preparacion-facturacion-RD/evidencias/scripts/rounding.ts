import { computeDocument } from '/home/user/virtex/apps/backend/api/src/app/invoices/sales-tax.engine';
import { EcfXmlBuilderService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-xml-builder.service';
import { EcfValidatorService } from '/home/user/virtex/apps/backend/api/src/app/einvoicing/regimes/do/ecf-validator.service';
import { TaxTreatment } from '/home/user/virtex/apps/backend/api/src/app/invoices/entities/invoice-line-item.entity';
const cases: Array<[string, Array<[number, number]>]> = [
  ['3 líneas de 0.03', [[1, 0.03], [1, 0.03], [1, 0.03]]],
  ['ticket de colmado: 12 artículos de RD$ 27.50', Array.from({ length: 12 }, () => [1, 27.5] as [number, number])],
  ['ferretería: 40 líneas de RD$ 12.25', Array.from({ length: 40 }, () => [1, 12.25] as [number, number])],
  ['mixto', [[3, 13.33], [7, 2.11], [1, 99.99], [2, 45.55], [5, 0.85], [9, 1.27]]],
];
const b = new EcfXmlBuilderService(); const v = new EcfValidatorService();
for (const [name, lines] of cases) {
  const doc: any = computeDocument({ countryCode: 'DO', currencyCode: 'DOP', statutoryTaxRates: [0, 0.16, 0.18],
    lines: lines.map(([q, p]) => ({ quantity: q, unitPrice: p, taxTreatment: TaxTreatment.TAXED, taxRate: 0.18, isService: false })) } as any);
  const ctx: any = { tipoECF: '32', eNCF: 'E320000000001', tipoIngresos: '01', tipoPago: '1', fechaEmision: '10-12-2026', fechaHoraFirma: '10-12-2026 10:00:00',
    emisor: { rnc: '131190316', razonSocial: 'X SRL', direccion: 'Calle 1' }, formasPago: [{ forma: '1', monto: doc.total }],
    items: lines.map(([q, p]) => ({ nombre: 'a', indicadorBienoServicio: '1', cantidad: q, precioUnitario: p, itbisTasa: 0.18 })) };
  const xmlTotal = b.montoTotal(ctx);
  const errs = v.validate(ctx, xmlTotal, [0, 0.16, 0.18]).map((e: any) => e.messageKey);
  console.log(`${name}: factura ITBIS=${doc.tax} total=${doc.total} | XML total=${xmlTotal} | dif=${(doc.total - xmlTotal).toFixed(2)} | validador: ${errs.join(',') || 'OK'}`);
}
