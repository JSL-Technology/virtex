import { readReceivedDocument } from '../../../markets';
import {
  EcfBuildContext,
  EcfXmlBuilderService,
} from './ecf-xml-builder.service';

/**
 * A supplier's e-CF, read back into the purchase it is for. The documents are the ones this
 * product's own builder writes — validated against the DGII's XSD in `ecf-xsd-conformance.spec.ts` —
 * so the reader is held to the schema's real structure, not to a fixture written for it.
 */
describe('Received e-CF → purchase reading (DO)', () => {
  const builder = new EcfXmlBuilderService();

  const context = (
    overrides: Partial<EcfBuildContext> = {},
  ): EcfBuildContext => ({
    tipoECF: '31',
    eNCF: 'E310000000123',
    fechaVencimientoSecuencia: '31-12-2027',
    tipoIngresos: '01',
    tipoPago: '1',
    formasPago: [{ forma: '2', monto: 1430 }],
    fechaEmision: '05-09-2026',
    fechaHoraFirma: '05-09-2026 10:15:00',
    itbis: { general: 0.18, reduced: 0.16 },
    emisor: {
      rnc: '130862346',
      razonSocial: 'Suplidor & Hijos SRL',
      direccion: 'Calle 1',
      municipio: '320100',
      provincia: '320000',
    },
    comprador: { rnc: '131246753', razonSocial: 'Empresa SRL' },
    items: [
      {
        nombre: 'Resma de papel',
        indicadorBienoServicio: '1',
        cantidad: 2,
        precioUnitario: 500,
        itbisTasa: 0.18,
      },
      {
        nombre: 'Servicio de entrega',
        indicadorBienoServicio: '2',
        cantidad: 1,
        precioUnitario: 250,
        itbisTasa: 0,
        exento: true,
      },
    ],
    ...overrides,
  });

  it('reads the supplier, the document, the dates, the lines and the totals of a crédito fiscal', () => {
    const reading = readReceivedDocument('DO', builder.build(context()));
    expect(reading).toEqual({
      documentKind: 'invoice',
      supplierName: 'Suplidor & Hijos SRL',
      supplierTaxId: '130862346',
      supplierContact: { address: 'Calle 1', email: null, phone: null },
      buyerTaxId: '131246753',
      supplierFiscalNumber: 'E310000000123',
      modifiedSupplierFiscalNumber: null,
      issueDate: '2026-09-05',
      dueDate: null,
      currencyCode: 'DOP',
      paymentMethodCode: '02',
      lines: [
        {
          description: 'Resma de papel',
          code: null,
          quantity: 2,
          unitPrice: 500,
          amount: 1000,
          nature: 'GOODS',
          taxRate: 0.18,
        },
        {
          description: 'Servicio de entrega',
          code: null,
          quantity: 1,
          unitPrice: 250,
          amount: 250,
          nature: 'SERVICES',
          taxRate: 0,
        },
      ],
      documentAdjustment: null,
      subtotal: 1250,
      taxAmount: 180,
      serviceCharge: null,
      exciseAmount: null,
      otherTaxes: null,
      total: 1430,
    });
  });

  it('reads a sale on credit as the 606 «compra a crédito», with its deadline', () => {
    const reading = readReceivedDocument(
      'DO',
      builder.build(
        context({
          tipoPago: '2',
          formasPago: undefined,
          fechaLimitePago: '05-10-2026',
        }),
      ),
    );
    expect(reading?.paymentMethodCode).toBe('04');
    expect(reading?.dueDate).toBe('2026-10-05');
  });

  it('calls two different payment forms mixed', () => {
    const reading = readReceivedDocument(
      'DO',
      builder.build(
        context({
          formasPago: [
            { forma: '1', monto: 430 },
            { forma: '3', monto: 1000 },
          ],
        }),
      ),
    );
    expect(reading?.paymentMethodCode).toBe('07');
  });

  it('separates the propina legal from the selectivo al consumo', () => {
    const reading = readReceivedDocument(
      'DO',
      builder.build(
        context({
          formasPago: [{ forma: '1', monto: 1398 }],
          montoPropinaLegal: 100,
          items: [
            {
              nombre: 'Bebida',
              indicadorBienoServicio: '1',
              cantidad: 1,
              precioUnitario: 1000,
              itbisTasa: 0.18,
              impuestosAdicionales: [{ tipo: '023', tasa: 10, monto: 100 }],
            },
          ],
        }),
      ),
    );
    expect(reading).toMatchObject({
      subtotal: 1000,
      // The ISC ad valorem is inside the ITBIS base (Formato e-CF, field 101).
      taxAmount: 198,
      serviceCharge: 100,
      exciseAmount: 100,
      otherTaxes: null,
    });
    expect(reading?.total).toBe(1398);
  });

  it('reads a credit note with the comprobante it modifies', () => {
    const reading = readReceivedDocument(
      'DO',
      builder.build(
        context({
          tipoECF: '34',
          eNCF: 'E340000000007',
          fechaVencimientoSecuencia: undefined,
          formasPago: [{ forma: '1', monto: 1430 }],
          modifica: {
            eNCFModificado: 'E310000000100',
            fechaEmisionModificado: '01-09-2026',
            codigoModificacion: '3',
          },
        }),
      ),
    );
    expect(reading).toMatchObject({
      documentKind: 'credit_note',
      supplierFiscalNumber: 'E340000000007',
      modifiedSupplierFiscalNumber: 'E310000000100',
    });
  });

  it('does not read what is not a supplier’s sale: a purchase the buyer issued, or not an e-CF at all', () => {
    expect(
      readReceivedDocument(
        'DO',
        builder.build(context({ tipoECF: '41', eNCF: 'E410000000001' })),
      ),
    ).toBeNull();
    expect(
      readReceivedDocument(
        'DO',
        '<ACECF><DetalleAprobacionComercial/></ACECF>',
      ),
    ).toBeNull();
    expect(readReceivedDocument('DO', 'not xml')).toBeNull();
    // A market whose receptor the product does not run reads nothing.
    expect(readReceivedDocument('MX', builder.build(context()))).toBeNull();
  });

  it('brings a price that includes ITBIS back to its base', () => {
    const xml = builder
      .build(
        context({
          items: [
            {
              nombre: 'Resma de papel',
              indicadorBienoServicio: '1',
              cantidad: 2,
              precioUnitario: 500,
              itbisTasa: 0.18,
            },
          ],
          formasPago: [{ forma: '1', monto: 1180 }],
        }),
      )
      .replace(
        '<IndicadorMontoGravado>0</IndicadorMontoGravado>',
        '<IndicadorMontoGravado>1</IndicadorMontoGravado>',
      )
      .replace(
        '<PrecioUnitarioItem>500.00</PrecioUnitarioItem>',
        '<PrecioUnitarioItem>590.00</PrecioUnitarioItem>',
      )
      .replace(
        '<MontoItem>1000.00</MontoItem>',
        '<MontoItem>1180.00</MontoItem>',
      );
    expect(xml).toContain('<IndicadorMontoGravado>1</IndicadorMontoGravado>');
    expect(xml).toContain('<MontoItem>1180.00</MontoItem>');
    expect(readReceivedDocument('DO', xml)?.lines).toEqual([
      {
        description: 'Resma de papel',
        code: null,
        quantity: 2,
        unitPrice: 500,
        amount: 1000,
        nature: 'GOODS',
        taxRate: 0.18,
      },
    ]);
  });

  it('takes the rate from the amounts when the document does not state it, and none from anywhere else', () => {
    const items = [{ nombre: 'Resma de papel', indicadorBienoServicio: '1' as const, cantidad: 2, precioUnitario: 500, itbisTasa: 0.18 }];
    const inclusive = builder
      .build(context({ items, formasPago: [{ forma: '1', monto: 1180 }] }))
      .replace('<IndicadorMontoGravado>0<', '<IndicadorMontoGravado>1<')
      .replace('<PrecioUnitarioItem>500.00<', '<PrecioUnitarioItem>590.00<')
      .replace('<MontoItem>1000.00<', '<MontoItem>1180.00<')
      .replace(/<ITBIS1>[^<]*<\/ITBIS1>/, '');
    expect(inclusive).not.toContain('<ITBIS1>');
    expect(readReceivedDocument('DO', inclusive)?.lines).toEqual([
      expect.objectContaining({ unitPrice: 500, amount: 1000, taxRate: 0.18 }),
    ]);
    // Without the amounts either, the price without tax is not known: it is not guessed.
    const bare = inclusive.replace(/<TotalITBIS1>[^<]*<\/TotalITBIS1>/, '');
    expect(readReceivedDocument('DO', bare)?.lines).toEqual([expect.objectContaining({ unitPrice: null, amount: null, taxRate: null })]);
  });

  it('spreads a discount over the whole document on the lines of its rate, down to the base stated', () => {
    const reading = readReceivedDocument(
      'DO',
      builder.build(
        context({
          items: [
            { nombre: 'A', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 200, itbisTasa: 0.18 },
            { nombre: 'B', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 100, itbisTasa: 0.18 },
            { nombre: 'C', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 250, itbisTasa: 0, exento: true },
          ],
          descuentosGlobales: [{ indicadorFacturacion: 1, monto: 100, descripcion: 'Pronto pago' }],
          formasPago: [{ forma: '1', monto: 486 }],
        }),
      ),
    );
    // 300 − 100 = 200 taxed, and the exempt line untouched.
    expect(reading?.lines.map((line) => line.amount)).toEqual([133.33, 66.67, 250]);
    expect(reading).toMatchObject({ subtotal: 450, taxAmount: 36, total: 486, documentAdjustment: -100 });
  });
});
