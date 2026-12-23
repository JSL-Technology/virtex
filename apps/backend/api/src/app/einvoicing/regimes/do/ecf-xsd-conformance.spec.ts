import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { ecfSchemaName, EcfType } from './dgii-xsd';
import { EcfBuildContext, EcfBuildError, EcfXmlBuilderService } from './ecf-xml-builder.service';
import { EcfValidatorService } from './ecf-validator.service';

/**
 * Every e-CF type, built by the real builder and validated by libxml2 against the DGII's own XSD.
 *
 * This is the test the product did not have: until 2026-12 the builder was checked against what its
 * authors believed the format to be, and not one of the ten types validated against the schema
 * (audit 2026-12-10, C-01). Each case below is a document shape the product issues; a case that
 * stops validating is a comprobante reception would refuse.
 */
describe('e-CF ↔ DGII XSD conformance', () => {
  const builder = new EcfXmlBuilderService();
  const schema = new DgiiSchemaValidatorService();
  const validator = new EcfValidatorService();
  /** The ITBIS rates in force on the fixtures' dates (statutory_tax_rates, DO, 2026). */
  const RATES_IN_FORCE = [0, 0.16, 0.18];

  /**
   * A fixture is a document the PRODUCT would issue, so it must also pass the business rules the
   * adapter applies before the schema (audit 2026-12-12, N-06). The schema alone accepted a
   * comprobante whose payments did not add up to its total.
   */
  const expectIssuable = (ctx: EcfBuildContext) =>
    expect(validator.validate(ctx, builder.montoTotal(ctx), RATES_IN_FORCE)).toEqual([]);

  const base = (overrides: Partial<EcfBuildContext> = {}): EcfBuildContext => ({
    tipoECF: '31',
    eNCF: 'E310000000001',
    fechaVencimientoSecuencia: '31-12-2027',
    tipoIngresos: '01',
    tipoPago: '1',
    formasPago: [{ forma: '01', monto: 1180 }],
    fechaEmision: '31-08-2026',
    fechaHoraFirma: '31-08-2026 10:15:00',
    emisor: {
      rnc: '199190319',
      razonSocial: 'Sonda Comercial SRL',
      nombreComercial: 'Sonda',
      direccion: 'Av. Winston Churchill 1099',
      municipio: '320100',
      provincia: '320000',
      telefono: '(809) 555-0101',
      correo: 'facturas@sonda.do',
      webSite: 'sonda.do',
      actividadEconomica: 'Comercio al por mayor',
      numeroFacturaInterna: 'FAC-000001',
    },
    comprador: { rnc: '199234561', razonSocial: 'Cliente Ejemplo SRL', correo: 'ap@cliente.do', direccion: 'Calle 1 #2' },
    items: [{ nombre: 'Mercancía', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18, unidadMedida: '43' }],
    ...overrides,
  });

  const foreignBuyer = { identificadorExtranjero: 'P1234567', razonSocial: 'Foreign Buyer Inc' };
  const modifica = { eNCFModificado: 'E310000000001', fechaEmisionModificado: '15-07-2026', codigoModificacion: '3' };

  const cases: Array<[string, EcfBuildContext]> = [
    ['31 contado', base()],
    ['31 crédito', base({ tipoPago: '2', formasPago: undefined, fechaLimitePago: '30-09-2026', terminoPago: '30 dias' })],
    [
      '31 tasas mixtas, descuento por línea, cantidades fraccionarias',
      base({
        formasPago: [{ forma: '03', monto: 1710 }],
        items: [
          { nombre: 'Bien 18 %', indicadorBienoServicio: '1', cantidad: 2.375, precioUnitario: 400, descuentoMonto: 50, itbisTasa: 0.18, unidadMedida: '21' },
          { nombre: 'Bien 16 %', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 300, itbisTasa: 0.16 },
          { nombre: 'Servicio exento', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 200, itbisTasa: 0, exento: true },
          { nombre: 'Tasa cero', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 100, itbisTasa: 0 },
        ],
      }),
    ],
    ['31 en dólares', base({ otraMoneda: { tipoMoneda: 'USD', tipoCambio: 58.5 }, formasPago: [{ forma: '02', monto: 1180 }] })],
    [
      '31 con retenciones de ITBIS e ISR',
      base({
        items: [{ nombre: 'Honorarios', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18 }],
        itbisRetenido: 54,
        isrRetenido: 100,
      }),
    ],
    ['31 con propina legal', base({ montoPropinaLegal: 100, formasPago: [{ forma: '01', monto: 1280 }] })],
    [
      '31 con ISC específico',
      base({
        items: [
          {
            nombre: 'Cerveza 12 oz',
            indicadorBienoServicio: '1',
            cantidad: 1,
            precioUnitario: 1000,
            itbisTasa: 0.18,
            // 1 × 5 % × 632.58 × 0.355 × 1 (Formato e-CF, field 107 c); inside the ITBIS base.
            impuestosAdicionales: [{ tipo: '006', tasa: 632.58, monto: 11.23 }],
            referencia: { cantidadReferencia: 1, unidadReferencia: '5', subcantidad: 0.355, codigoSubcantidad: '24', gradosAlcohol: 5 },
          },
        ],
        formasPago: [{ forma: '01', monto: 1193.25 }],
      }),
    ],
    [
      '31 con descuento global',
      base({ descuentosGlobales: [{ monto: 100, indicadorFacturacion: 1, descripcion: 'Pronto pago' }], formasPago: [{ forma: '01', monto: 1062 }] }),
    ],
    ['32 consumidor anónimo', base({ tipoECF: '32', eNCF: 'E320000000001', comprador: undefined, fechaVencimientoSecuencia: undefined })],
    ['32 con comprador', base({ tipoECF: '32', eNCF: 'E320000000002' })],
    // A delivery free of charge (F-07): TipoPago 3, no payment table, no deadline.
    ['32 entrega gratuita', base({ tipoECF: '32', eNCF: 'E320000000009', fechaVencimientoSecuencia: undefined, tipoPago: '3', formasPago: undefined })],
    // Decreto 587-24 art. 41: the e-CF that replaces a serie B issued under a declared contingency
    // cites it with CodigoModificacion 4 (Informe Técnico e-CF, §19.2.3).
    [
      '31 reemplazo de un B01 emitido en contingencia',
      base({ modifica: { eNCFModificado: 'B0100000123', fechaEmisionModificado: '01-10-2026', codigoModificacion: '4' } }),
    ],
    [
      '32 reemplazo de un B02 emitido en contingencia',
      base({
        tipoECF: '32',
        eNCF: 'E320000000003',
        comprador: undefined,
        fechaVencimientoSecuencia: undefined,
        modifica: { eNCFModificado: 'B0200000077', fechaEmisionModificado: '01-10-2026', codigoModificacion: '4' },
      }),
    ],
    ['33 nota de débito', base({ tipoECF: '33', eNCF: 'E330000000001', modifica })],
    [
      '34 nota de crédito',
      base({ tipoECF: '34', eNCF: 'E340000000001', modifica: { ...modifica, codigoModificacion: '1', razonModificacion: 'Devolución' } }),
    ],
    [
      '41 compras con retención',
      base({
        tipoECF: '41',
        eNCF: 'E410000000001',
        comprador: { rnc: '99914567898', razonSocial: 'Proveedor Informal' },
        items: [
          { nombre: 'Servicio de reparación', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18 },
          { nombre: 'Material', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 500, itbisTasa: 0, exento: true },
        ],
        itbisRetenido: 180,
        isrRetenido: 100,
        formasPago: [{ forma: '01', monto: 1680 }],
      }),
    ],
    [
      '43 gastos menores',
      base({
        tipoECF: '43',
        eNCF: 'E430000000001',
        comprador: undefined,
        items: [{ nombre: 'Peaje', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 100, itbisTasa: 0 }],
        formasPago: [{ forma: '01', monto: 100 }],
      }),
    ],
    [
      '44 regímenes especiales',
      base({
        tipoECF: '44',
        eNCF: 'E440000000001',
        items: [{ nombre: 'Insumo', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0, exento: true }],
        formasPago: [{ forma: '02', monto: 1000 }],
      }),
    ],
    ['45 gubernamental', base({ tipoECF: '45', eNCF: 'E450000000001' })],
    [
      '46 exportación',
      base({
        tipoECF: '46',
        eNCF: 'E460000000001',
        comprador: foreignBuyer,
        otraMoneda: { tipoMoneda: 'USD', tipoCambio: 58.5 },
        items: [{ nombre: 'Cacao en grano', indicadorBienoServicio: '1', cantidad: 100, precioUnitario: 3.5, itbisTasa: 0, unidadMedida: '21' }],
        formasPago: [{ forma: '02', monto: 350 }],
      }),
    ],
    [
      '47 pagos al exterior',
      base({
        tipoECF: '47',
        eNCF: 'E470000000001',
        comprador: foreignBuyer,
        items: [{ nombre: 'Licencia de software', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 1000, itbisTasa: 0 }],
        isrRetenido: 150,
        formasPago: [{ forma: '02', monto: 1000 }],
      }),
    ],
  ];

  /** Set to a directory to keep the documents, for an independent check with a native `xmllint`. */
  const dumpDir = process.env.ECF_XSD_DUMP_DIR;

  it.each(cases)('%s passes the business rules and validates against its XSD', async (label, ctx) => {
    expectIssuable(ctx);
    const xml = builder.build(ctx);
    const violations = await schema.validateUnsigned(xml, ecfSchemaName(ctx.tipoECF as EcfType), 'ECF');
    expect(violations).toEqual([]);
    if (dumpDir) {
      mkdirSync(dumpDir, { recursive: true });
      const name = `${label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.xml`;
      // With an empty Signature in the slot every e-CF schema reserves for it.
      writeFileSync(join(dumpDir, name), xml.replace('</ECF>', '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/></ECF>'));
    }
  });

  it('a schema-valid document whose payments do not add up is still refused by the rules', () => {
    const ctx = base({ formasPago: [{ forma: '01', monto: 2058.32 }] });
    expect(validator.validate(ctx, builder.montoTotal(ctx), RATES_IN_FORCE).map((i) => i.messageKey)).toContain(
      'einvoicing.do.payments_do_not_match_total',
    );
  });

  it('covers all ten types', () => {
    expect(new Set(cases.map(([, ctx]) => ctx.tipoECF))).toEqual(
      new Set(['31', '32', '33', '34', '41', '43', '44', '45', '46', '47']),
    );
  });

  it('fails a document the schema refuses, and says where', async () => {
    const xml = builder.build(base()).replace('<TipoIngresos>01</TipoIngresos>', '<TipoIngresos>99</TipoIngresos>');
    const violations = await schema.validateUnsigned(xml, 'e-CF 31 v.1.0.xsd', 'ECF');
    expect(violations.map((v) => v.element)).toContain('TipoIngresos');
  });

  describe('what each type carries', () => {
    const tag = (xml: string, name: string): string | null => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? null;

    it('never declares a deferred send unless authorized, and never as 0', () => {
      expect(builder.build(base())).not.toContain('IndicadorEnvioDiferido');
      expect(tag(builder.build(base({ envioDiferido: true })), 'IndicadorEnvioDiferido')).toBe('1');
    });

    it('declares that prices exclude ITBIS', () => {
      expect(tag(builder.build(base()), 'IndicadorMontoGravado')).toBe('0');
    });

    it('marks a credit note issued more than 30 days after the invoice', () => {
      const note = (fecha: string) =>
        builder.build(base({ tipoECF: '34', eNCF: 'E340000000001', modifica: { ...modifica, fechaEmisionModificado: fecha } }));
      expect(tag(note('15-07-2026'), 'IndicadorNotaCredito')).toBe('1'); // 47 days
      expect(tag(note('10-08-2026'), 'IndicadorNotaCredito')).toBe('0'); // 21 days
    });

    it('omits the sequence expiry on the 32 and the 34', () => {
      expect(builder.build(base({ tipoECF: '32', eNCF: 'E320000000001' }))).not.toContain('FechaVencimientoSecuencia');
      expect(builder.build(base({ tipoECF: '34', eNCF: 'E340000000001', modifica }))).not.toContain('FechaVencimientoSecuencia');
    });

    it('states amounts in pesos and the foreign currency apart', () => {
      const xml = builder.build(base({ otraMoneda: { tipoMoneda: 'USD', tipoCambio: 58.5 }, formasPago: [{ forma: '02', monto: 1180 }] }));
      expect(tag(xml, 'MontoTotal')).toBe('69030.00');
      expect(tag(xml, 'MontoTotalOtraMoneda')).toBe('1180.00');
      expect(tag(xml, 'MontoPago')).toBe('69030.00');
    });

    it('declares propina legal as Table I code 001, inside the total', () => {
      const xml = builder.build(base({ montoPropinaLegal: 100 }));
      expect(tag(xml, 'TipoImpuesto')).toBe('001');
      expect(tag(xml, 'MontoImpuestoAdicional')).toBe('100.00');
      expect(tag(xml, 'MontoTotal')).toBe('1280.00');
    });

    it('apportions document retentions to the lines', () => {
      const xml = builder.build(
        base({
          tipoECF: '41',
          eNCF: 'E410000000001',
          items: [
            { nombre: 'A', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 300, itbisTasa: 0.18 },
            { nombre: 'B', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 700, itbisTasa: 0.18 },
          ],
          itbisRetenido: 180,
          isrRetenido: 100,
        }),
      );
      expect(xml.match(/<MontoISRRetenido>([^<]*)</g)).toEqual(['<MontoISRRetenido>30.00<', '<MontoISRRetenido>70.00<']);
      expect(tag(xml, 'TotalITBISRetenido')).toBe('180.00');
    });

    it('refuses ITBIS on a type that is exempt by definition', () => {
      expect(() => builder.build(base({ tipoECF: '43', eNCF: 'E430000000001', comprador: undefined }))).toThrow(EcfBuildError);
    });

    it('refuses a retention on a type with nowhere to declare it', () => {
      expect(() => builder.build(base({ tipoECF: '32', eNCF: 'E320000000001', isrRetenido: 10 }))).toThrow(EcfBuildError);
    });

    it('refuses a credit-fiscal invoice without its buyer', () => {
      expect(() => builder.build(base({ comprador: undefined }))).toThrow(EcfBuildError);
    });
  });

  describe('resumen de factura de consumo (RFCE)', () => {
    const consumo = (overrides: Partial<EcfBuildContext> = {}) =>
      base({ tipoECF: '32', eNCF: 'E320000000001', comprador: undefined, fechaVencimientoSecuencia: undefined, ...overrides });

    const summaries: Array<[string, EcfBuildContext]> = [
      ['rfce consumidor anónimo', consumo()],
      ['rfce con comprador', consumo({ comprador: base().comprador })],
      [
        'rfce tasas mixtas e ISC',
        consumo({
          formasPago: [{ forma: '01', monto: 1641.25 }],
          items: [
            { nombre: 'Bien 18 %', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18,
              impuestosAdicionales: [{ tipo: '006', tasa: 632.58, monto: 11.23 }],
              referencia: { cantidadReferencia: 1, unidadReferencia: '5', subcantidad: 0.355, codigoSubcantidad: '24', gradosAlcohol: 5 }, },
            { nombre: 'Bien 16 %', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 300, itbisTasa: 0.16 },
            { nombre: 'Exento', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 100, itbisTasa: 0, exento: true },
          ],
        }),
      ],
    ];

    it.each(summaries)('%s passes the business rules and validates against RFCE 32 v.1.0.xsd', async (label, ctx) => {
      expectIssuable(ctx);
      const xml = builder.buildRfce(ctx, 'AbC1+/');
      expect(await schema.validateUnsigned(xml, 'RFCE 32 v.1.0.xsd', 'RFCE')).toEqual([]);
      if (dumpDir) {
        mkdirSync(dumpDir, { recursive: true });
        writeFileSync(
          join(dumpDir, `${label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.xml`),
          xml.replace('</RFCE>', '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/></RFCE>'),
        );
      }
    });

    it('quotes the same totals as the full e-CF', () => {
      const ctx = summaries[2][1];
      const full = builder.build(ctx);
      const summary = builder.buildRfce(ctx, 'AbC1+/');
      const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
      for (const name of ['MontoGravadoTotal', 'MontoGravadoI1', 'MontoGravadoI2', 'MontoExento', 'TotalITBIS', 'TotalITBIS1',
        'TotalITBIS2', 'MontoImpuestoAdicional', 'MontoTotal']) {
        expect([name, tag(summary, name)]).toEqual([name, tag(full, name)]);
      }
      expect(tag(summary, 'CodigoSeguridadeCF')).toBe('AbC1+/');
      expect(summary).not.toContain('DetallesItems');
    });

    it('is only for an E32 under RD$250,000', () => {
      expect(() => builder.buildRfce(base(), 'AbC1+/')).toThrow(EcfBuildError);
      const big = consumo({ items: [{ nombre: 'Equipo', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 250_000, itbisTasa: 0 }],
        formasPago: [{ forma: '01', monto: 250_000 }] });
      expect(() => builder.buildRfce(big, 'AbC1+/')).toThrow(EcfBuildError);
      expect(EcfXmlBuilderService.isConsumoSummary('32', 249_999.99)).toBe(true);
      expect(EcfXmlBuilderService.isConsumoSummary('32', 250_000)).toBe(false);
      expect(EcfXmlBuilderService.isConsumoSummary('31', 100)).toBe(false);
    });
  });
});
