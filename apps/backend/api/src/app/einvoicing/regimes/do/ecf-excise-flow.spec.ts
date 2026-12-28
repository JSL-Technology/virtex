import { TaxTreatment } from '@virtex/shared/types';
import { excise, EXCISE_KEYS as K } from '../../../markets/do/taxes/excise';
import { computeDocument } from '../../../invoices/sales-tax.engine';
import { InvoiceLineItem } from '../../../invoices/entities/invoice-line-item.entity';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { exciseOf } from './dgii.adapter';
import { EcfBuildContext, EcfXmlBuilderService } from './ecf-xml-builder.service';
import { EcfValidatorService } from './ecf-validator.service';

/**
 * The ISC from the product to the DGII's schema (audit 2026-12-12, N-03): the market computes it
 * by the product's Table I codes, the engine charges it and the ITBIS on it, the line records it,
 * the adapter states it, and the e-CF that comes out passes the business rules and the XSD with
 * the same total the invoice charged.
 */
describe('ISC, product to e-CF', () => {
  const builder = new EcfXmlBuilderService();
  const schema = new DgiiSchemaValidatorService();
  const validator = new EcfValidatorService();

  const beer = {
    [K.specificCode]: '006',
    [K.adValoremCode]: '023',
    [K.alcoholDegrees]: '5',
    [K.referenceQuantity]: '24',
    [K.subquantity]: '0.355',
    [K.referenceUnitPrice]: '150',
  };

  function issue(attributes: Record<string, string>, line: { quantity: number; unitPrice: number; unit: string; specificRate: number | null }) {
    const result = excise.compute({
      attributes,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitOfMeasure: line.unit,
      specificRate: line.specificRate,
      generalTaxRate: 0.18,
      exchangeRate: 1,
      // The DGII's worked examples use their own rates: a date before the official catalogue.
      date: '2026-06-15',
    });
    if (!result.ok) throw new Error(result.messageKey);
    const document = computeDocument({
      countryCode: 'DO',
      statutoryTaxRates: [0.18, 0.16, 0],
      currencyCode: 'DOP',
      lines: [
        {
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          taxTreatment: TaxTreatment.TAXED,
          taxRate: 0.18,
          exciseComponents: result.components,
          isService: false,
        },
      ],
    });
    const computed = document.lines[0];
    const recorded = Object.assign(new InvoiceLineItem(), {
      exciseAmount: computed.exciseAmount,
      exciseDetails: { excises: computed.excises, attributes: result.attributes },
    });
    const ctx: EcfBuildContext = {
      tipoECF: '31',
      eNCF: 'E310000000001',
      fechaVencimientoSecuencia: '31-12-2027',
      tipoIngresos: '01',
      tipoPago: '1',
      formasPago: [{ forma: '01', monto: document.total }],
      fechaEmision: '31-08-2026',
      fechaHoraFirma: '31-08-2026 10:15:00',
      emisor: { rnc: '131190316', razonSocial: 'Destilería Ejemplo SRL', direccion: 'Av. 27 de Febrero 1', numeroFacturaInterna: 'FAC-1' },
      comprador: { rnc: '101234563', razonSocial: 'Colmado Ejemplo SRL' },
      items: [
        {
          nombre: 'Cerveza',
          indicadorBienoServicio: '1',
          cantidad: line.quantity,
          unidadMedida: line.unit === 'GRANEL' ? '18' : '6',
          precioUnitario: line.unitPrice,
          itbisTasa: 0.18,
          ...exciseOf(recorded, 1),
        },
      ],
      itbis: { general: 0.18, reduced: 0.16 },
    };
    return { document, ctx };
  }

  it('issues a case of beer: specific and ad valorem, inside the ITBIS base, total for total', async () => {
    const { document, ctx } = issue(beer, { quantity: 10, unitPrice: 2500, unit: 'CAJA', specificRate: 632.58 });
    expect(document.excise).toBe(5223.31);
    expect(document.tax).toBe(5440.2);
    expect(validator.validate(ctx, builder.montoTotal(ctx))).toEqual([]);
    expect(builder.montoTotal(ctx)).toBe(document.total);
    const xml = builder.build(ctx);
    expect(await schema.validateUnsigned(xml, 'e-CF 31 v.1.0.xsd', 'ECF')).toEqual([]);
    expect(xml).toContain('<MontoImpuestoSelectivoConsumoEspecifico>2694.79</MontoImpuestoSelectivoConsumoEspecifico>');
    expect(xml).toContain('<MontoImpuestoSelectivoConsumoAdvalorem>2528.52</MontoImpuestoSelectivoConsumoAdvalorem>');
    expect(xml).toContain('<TotalITBIS1>5440.20</TotalITBIS1>');
  });

  it('issues a bulk sale with the ad valorem only', async () => {
    const { document, ctx } = issue(beer, { quantity: 50, unitPrice: 100, unit: 'GRANEL', specificRate: null });
    expect(document.excise).toBe(650);
    expect(validator.validate(ctx, builder.montoTotal(ctx))).toEqual([]);
    expect(builder.montoTotal(ctx)).toBe(document.total);
    expect(await schema.validateUnsigned(builder.build(ctx), 'e-CF 31 v.1.0.xsd', 'ECF')).toEqual([]);
  });

  it('refuses, before signing, an ad valorem without the specific tax of the same product', () => {
    const { ctx } = issue(beer, { quantity: 1, unitPrice: 2500, unit: 'CAJA', specificRate: 632.58 });
    ctx.items[0].impuestosAdicionales = ctx.items[0].impuestosAdicionales?.filter((tax) => tax.tipo === '023');
    expect(validator.validate(ctx, builder.montoTotal(ctx)).map((issue) => issue.messageKey)).toContain(
      'einvoicing.do.ad_valorem_excise_needs_specific',
    );
  });

  it('refuses a line whose excise has no Table I code', () => {
    const recorded = Object.assign(new InvoiceLineItem(), { exciseAmount: 50, exciseDetails: null });
    expect(() => exciseOf(recorded, 1)).toThrow();
  });
});
