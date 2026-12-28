import { EcfXmlBuilderService, EcfBuildContext } from './ecf-xml-builder.service';
import { EcfValidatorService } from './ecf-validator.service';

/**
 * The comprobante the DGII actually receives.
 *
 * Nothing tested this. The builder emitted eleven elements, omitted everything else the schema
 * marks mandatory, coded nothing, and could not express a foreign currency — and the only way to
 * discover any of that was a rejection with the e-NCF already spent.
 */
describe('e-CF XML builder', () => {
  const builder = new EcfXmlBuilderService();
  const validator = new EcfValidatorService();

  const context = (overrides: Partial<EcfBuildContext> = {}): EcfBuildContext => ({
    tipoECF: '31',
    eNCF: 'E310000000001',
    fechaVencimientoSecuencia: '31-12-2027',
    tipoIngresos: '01',
    tipoPago: '1',
    formasPago: [{ forma: '01', monto: 1180 }],
    fechaEmision: '31-08-2026',
    fechaHoraFirma: '31-08-2026 10:15:00',
    emisor: {
      rnc: '131190316',
      razonSocial: 'ACME SRL',
      direccion: 'Av. 27 de Febrero 100',
      municipio: '320100',
      provincia: '320000',
    },
    comprador: { rnc: '101234563', razonSocial: 'Cliente SRL' },
    items: [
      {
        nombre: 'Mercancía',
        indicadorBienoServicio: '1',
        cantidad: 1,
        precioUnitario: 1000,
        itbisTasa: 0.18,
      },
    ],
    // Ley 253-12, in force in 2026.
    itbis: { general: 0.18, reduced: 0.16 },
    ...overrides,
  });

  const value = (xml: string, tag: string): string | null => {
    const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
    return match ? match[1] : null;
  };

  describe('structure', () => {
    it('has the bare ECF root the schema declares, with no namespace', () => {
      expect(builder.build(context())).toMatch(/<ECF><Encabezado>/);
    });

    it('carries the authorization expiry the schema requires', () => {
      expect(value(builder.build(context()), 'FechaVencimientoSecuencia')).toBe('31-12-2027');
    });

    it('declares the payment breakdown on a cash sale', () => {
      const xml = builder.build(context());
      expect(xml).toContain('<TablaFormasPago>');
      expect(value(xml, 'FormaPago')).toBe('1');
      expect(value(xml, 'MontoPago')).toBe('1180.00');
    });

    it('declares the payment deadline on a credit sale instead', () => {
      const xml = builder.build(
        context({ tipoPago: '2', formasPago: undefined, fechaLimitePago: '30-09-2026' }),
      );
      expect(xml).not.toContain('<TablaFormasPago>');
      expect(value(xml, 'FechaLimitePago')).toBe('30-09-2026');
    });

    it('declares a delivery free of charge as TipoPago 3, with no payment table and no deadline (F-07)', () => {
      const xml = builder.build(
        context({ tipoECF: '32', eNCF: 'E320000000001', fechaVencimientoSecuencia: undefined, tipoPago: '3', formasPago: undefined }),
      );
      expect(value(xml, 'TipoPago')).toBe('3');
      expect(xml).not.toContain('<TablaFormasPago>');
      expect(xml).not.toContain('<FechaLimitePago>');
    });

    it('numbers the lines from one, and leaves pagination to multi-page printouts', () => {
      const xml = builder.build(
        context({
          items: [
            { nombre: 'A', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 100, itbisTasa: 0.18 },
            { nombre: 'B', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 100, itbisTasa: 0.18 },
          ],
        }),
      );
      expect(xml).toContain('<NumeroLinea>1</NumeroLinea>');
      expect(xml).toContain('<NumeroLinea>2</NumeroLinea>');
      expect(xml).not.toContain('<Paginacion>');
    });
  });

  describe('tax buckets', () => {
    it('separates the 18 % and 16 % bases', () => {
      const xml = builder.build(
        context({
          items: [
            { nombre: 'A', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0.18 },
            { nombre: 'B', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 500, itbisTasa: 0.16 },
          ],
        }),
      );
      expect(value(xml, 'MontoGravadoI1')).toBe('1000.00');
      expect(value(xml, 'MontoGravadoI2')).toBe('500.00');
      expect(value(xml, 'TotalITBIS1')).toBe('180.00');
      expect(value(xml, 'TotalITBIS2')).toBe('80.00');
      expect(value(xml, 'MontoTotal')).toBe('1760.00');
    });

    it('distinguishes an exempt line from a zero-rated one', () => {
      // Exempt (4) carries no right to deduct; zero-rated (3) — an export — does. Collapsing both
      // onto "exempt" denies the exporter a deduction they are entitled to.
      const xml = builder.build(
        context({
          items: [
            { nombre: 'Libro', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 300, itbisTasa: 0, exento: true },
            { nombre: 'Export', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 200, itbisTasa: 0 },
          ],
        }),
      );
      expect(value(xml, 'MontoExento')).toBe('300.00');
      expect(value(xml, 'MontoGravadoI3')).toBe('200.00');
      expect(xml).toContain('<IndicadorFacturacion>4</IndicadorFacturacion>');
      expect(xml).toContain('<IndicadorFacturacion>3</IndicadorFacturacion>');
    });

    it('declares ISC by its Table I code, in the element its code range calls for, inside the ITBIS base', () => {
      // Formato e-CF, field 101: TotalITBIS1 = (MontoGravadoI1 + ISC 006–039) × 18 %. The ISC is
      // added to the total as MontoImpuestoAdicional, not hidden in an item element no schema has.
      const xml = builder.build(
        context({
          items: [
            {
              nombre: 'Bebida', indicadorBienoServicio: '1', cantidad: 1,
              precioUnitario: 1000, itbisTasa: 0.18,
              impuestosAdicionales: [{ tipo: '023', tasa: 10, monto: 100 }],
            },
          ],
        }),
      );
      expect(value(xml, 'MontoGravadoI1')).toBe('1000.00');
      expect(value(xml, 'TotalITBIS')).toBe('198.00');
      expect(value(xml, 'MontoImpuestoAdicional')).toBe('100.00');
      expect(value(xml, 'MontoImpuestoSelectivoConsumoAdvalorem')).toBe('100.00');
      expect(value(xml, 'MontoTotal')).toBe('1298.00');
      expect(xml).not.toContain('<MontoImpuestoSelectivoConsumoEspecifico>');
    });

    it('keeps the taxes of codes 001–005 outside the ITBIS base', () => {
      const xml = builder.build(
        context({
          items: [
            {
              nombre: 'Servicio de telecomunicaciones', indicadorBienoServicio: '2', cantidad: 1,
              precioUnitario: 1000, itbisTasa: 0.18,
              impuestosAdicionales: [{ tipo: '004', tasa: 10, monto: 100 }],
            },
          ],
        }),
      );
      expect(value(xml, 'TotalITBIS')).toBe('180.00');
      expect(value(xml, 'OtrosImpuestosAdicionales')).toBe('100.00');
      expect(value(xml, 'MontoTotal')).toBe('1280.00');
    });

    it('states the item fields the DGII recomputes the ISC from, in the schema order', () => {
      const xml = builder.build(
        context({
          items: [
            {
              nombre: 'Cerveza, caja de 24', indicadorBienoServicio: '1', cantidad: 10, unidadMedida: '6',
              precioUnitario: 2500, itbisTasa: 0.18,
              impuestosAdicionales: [
                { tipo: '006', tasa: 632.58, monto: 2694.79 },
                { tipo: '023', tasa: 10, monto: 2528.52 },
              ],
              referencia: { cantidadReferencia: 24, unidadReferencia: '5', subcantidad: 0.355, codigoSubcantidad: '24', gradosAlcohol: 5, precioUnitarioReferencia: 150 },
            },
          ],
        }),
      );
      const item = xml.slice(xml.indexOf('<Item>'), xml.indexOf('</Item>'));
      const order = ['UnidadMedida', 'CantidadReferencia', 'UnidadReferencia', 'TablaSubcantidad', 'GradosAlcohol', 'PrecioUnitarioReferencia', 'PrecioUnitarioItem'];
      const positions = order.map((name) => item.indexOf(`<${name}>`));
      expect(positions.every((p) => p >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      expect(value(item, 'Subcantidad')).toBe('0.355');
      expect(value(item, 'GradosAlcohol')).toBe('5.00');
      // (25000 + 2694.79 + 2528.52) × 18 %
      expect(value(xml, 'TotalITBIS1')).toBe('5440.20');
    });
  });

  /**
   * R-21: `IndicadorMontoGravado` was always 0, and nothing said why that could be trusted. It can:
   * every amount this product sends is net of ITBIS (the sale computes the tax on top), and a line
   * whose recorded ITBIS shows the price already carried it is refused before anything is built —
   * so 0 never declares a price that included the tax. Where nothing is gravado the field, which is
   * conditional on a gravado line, is left out.
   */
  describe('TipoIngresos (QA-01)', () => {
    it('is stated where the type has it, and refused missing there', () => {
      expect(value(builder.build(context()), 'TipoIngresos')).toBe('01');
      expect(() => builder.build(context({ tipoIngresos: undefined }))).toThrow(
        expect.objectContaining({ field: 'TipoIngresos', messageKey: 'einvoicing.do.income_type_required' }),
      );
    });

    it('is absent from the documents a buyer issues for a purchase, whose schema has no such element', () => {
      expect(EcfXmlBuilderService.declaresIncomeType('31')).toBe(true);
      for (const type of ['41', '43', '47']) expect(EcfXmlBuilderService.declaresIncomeType(type)).toBe(false);
      const xml = builder.build(
        context({
          tipoECF: '41',
          eNCF: 'E410000000001',
          tipoIngresos: undefined,
          comprador: { rnc: '00114567894', razonSocial: 'Proveedor Informal' },
          itbisRetenido: 180,
        }),
      );
      expect(xml).not.toContain('<TipoIngresos>');
    });
  });

  describe('IndicadorMontoGravado (R-21)', () => {
    it('declares net prices on a document with gravado lines', () => {
      expect(value(builder.build(context()), 'IndicadorMontoGravado')).toBe('0');
    });

    it('leaves the indicator out where no line is gravado', () => {
      const xml = builder.build(
        context({
          items: [{ nombre: 'Libro', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1000, itbisTasa: 0, exento: true }],
          formasPago: [{ forma: '01', monto: 1000 }],
        }),
      );
      expect(xml).not.toContain('<IndicadorMontoGravado>');
    });

    it('refuses a line whose price already carried its ITBIS, rather than declare it net', () => {
      // 1 180 with the tax inside it: 18 % of the net 1 000 recorded, where the line's own base asks 212.40.
      const inclusive = context({
        items: [{ nombre: 'Mercancía', indicadorBienoServicio: '1', cantidad: 1, precioUnitario: 1180, itbisTasa: 0.18, itbisMonto: 180 }],
      });
      expect(() => builder.build(inclusive)).toThrow(
        expect.objectContaining({ field: 'TotalITBIS', messageKey: 'einvoicing.do.line_itbis_does_not_follow_from_line' }),
      );
    });
  });

  describe('one total, one source', () => {
    it('reports the same total it emits, so the QR cannot disagree with the comprobante', () => {
      const ctx = context({
        items: Array.from({ length: 7 }, (_, i) => ({
          nombre: `Línea ${i + 1}`,
          indicadorBienoServicio: '1' as const,
          cantidad: 3,
          precioUnitario: 10.01 + i * 0.37,
          itbisTasa: 0.18,
        })),
      });
      expect(value(builder.build(ctx), 'MontoTotal')).toBe(builder.montoTotal(ctx).toFixed(2));
    });
  });

  describe('foreign currency', () => {
    it('declares the currency and rate, with the totals in pesos and the dollars beside them', () => {
      const xml = builder.build(
        context({ otraMoneda: { tipoMoneda: 'USD', tipoCambio: 58.5 }, items: [
          { nombre: 'Servicio', indicadorBienoServicio: '2', cantidad: 1, precioUnitario: 17.09, itbisTasa: 0.18 },
        ] }),
      );
      expect(value(xml, 'TipoMoneda')).toBe('USD');
      expect(value(xml, 'TipoCambio')).toBe('58.50');
      expect(value(xml, 'MontoTotalOtraMoneda')).toBe('20.17');
      expect(value(xml, 'MontoItemOtraMoneda')).toBe('17.09');
      // The sale is recorded in dollars: 17.09 + ITBIS 3.08 (17.09 × 0.18 = 3.0762, rounded on the
      // line) = 20.17 USD. Each line is converted with the declared rate, so the pesos are
      // 999.77 (17.09 × 58.5) + 180.18 (3.08 × 58.5) = 1179.95, which is exactly 20.17 × 58.5.
      // Recomputing the ITBIS on the converted base (999.77 × 0.18 = 179.96) would declare
      // 1179.73 pesos for a 20.17-dollar sale: the drift I-01 of the 2026-12-13 audit removed.
      expect(value(xml, 'MontoTotal')).toBe('1179.95');
      expect(value(xml, 'TotalITBISOtraMoneda')).toBe('3.08');
    });
  });

  describe('credit notes', () => {
    it('references the comprobante it modifies, with the reason it was issued', () => {
      const xml = builder.build(
        context({
          tipoECF: '34',
          eNCF: 'E340000000001',
          modifica: {
            eNCFModificado: 'E310000000001',
            fechaEmisionModificado: '30-08-2026',
            // An annulment is code 1. The previous builder always transmitted 3 (corrects amounts),
            // even when the note annulled the document outright.
            codigoModificacion: '1',
          },
        }),
      );
      expect(value(xml, 'NCFModificado')).toBe('E310000000001');
      expect(value(xml, 'CodigoModificacion')).toBe('1');
    });
  });

  describe('the rates of its date (audit 2026-12-27, FU-09)', () => {
    const line = (itbisTasa: number, exento = false) => ({ nombre: 'X', indicadorBienoServicio: '1' as const, cantidad: 1, precioUnitario: 1000, itbisTasa, exento });

    it('writes a general rate the law changed as group 1, with its own percentage', () => {
      const xml = builder.build(context({ itbis: { general: 0.19, reduced: 0.17 }, items: [line(0.19), line(0.17)], formasPago: [{ forma: '01', monto: 2360 }] }));
      expect([value(xml, 'ITBIS1'), value(xml, 'MontoGravadoI1'), value(xml, 'TotalITBIS1')]).toEqual(['19', '1000.00', '190.00']);
      expect([value(xml, 'ITBIS2'), value(xml, 'MontoGravadoI2'), value(xml, 'TotalITBIS2')]).toEqual(['17', '1000.00', '170.00']);
      expect(value(xml, 'MontoGravadoI3')).toBeNull();
    });

    it('refuses a line at a rate not in force, which used to be sent as «tasa cero»', () => {
      expect(() => builder.build(context({ items: [line(0.18), line(0.19)] }))).toThrow(
        expect.objectContaining({
          field: 'IndicadorFacturacion',
          messageKey: 'einvoicing.do.item_tax_rate_not_in_force',
          params: { line: 2, rate: 0.19 },
        }),
      );
      expect(() => builder.build(context({ itbis: { general: 0.18, reduced: null }, items: [line(0.16)] }))).toThrow(
        expect.objectContaining({ messageKey: 'einvoicing.do.item_tax_rate_not_in_force' }),
      );
    });

    it('tells the exempt line from the one at zero', () => {
      const xml = builder.build(context({ items: [line(0, true), line(0)], formasPago: [{ forma: '01', monto: 2000 }] }));
      expect([...xml.matchAll(/<IndicadorFacturacion>(\d)</g)].map((match) => match[1])).toEqual(['4', '3']);
    });
  });

  describe('validation before signing', () => {
    it('passes a complete comprobante', () => {
      expect(validator.validate(context(), 1180)).toEqual([]);
    });

    it.each([
      ['sin vencimiento de secuencia', { fechaVencimientoSecuencia: undefined }, 'FechaVencimientoSecuencia'],
      ['sin dirección del emisor', { emisor: { rnc: '131190316', razonSocial: 'ACME' } }, 'DireccionEmisor'],
      ['sin comprador en crédito fiscal', { comprador: undefined }, 'RNCComprador'],
      ['sin forma de pago al contado', { formasPago: [] }, 'TablaFormasPago'],
    ])('rejects a comprobante %s', (_label, overrides, field) => {
      const issues = validator.validate(context(overrides as Partial<EcfBuildContext>), 1180);
      expect(issues.map((i) => i.field)).toContain(field);
    });

    // R-21: a comprobante with no signing time was built as signed at midnight of its emission date.
    it('refuses a comprobante whose signing time nobody stated, instead of printing midnight', () => {
      const unsigned = { ...context(), fechaHoraFirma: undefined } as unknown as EcfBuildContext;
      expect(validator.validate(unsigned, 1180)).toContainEqual({
        field: 'FechaHoraFirma',
        messageKey: 'einvoicing.do.signing_time_required',
      });
      expect(() => builder.build(unsigned)).toThrow(
        expect.objectContaining({ field: 'FechaHoraFirma', messageKey: 'einvoicing.do.signing_time_required' }),
      );
    });

    it('passes a credit note and a consumo, which carry no sequence expiry', () => {
      const note = context({
        tipoECF: '34', eNCF: 'E340000000001', fechaVencimientoSecuencia: undefined,
        modifica: { eNCFModificado: 'E310000000001', fechaEmisionModificado: '30-08-2026', codigoModificacion: '1' },
      });
      expect(validator.validate(note, 1180)).toEqual([]);
    });

    describe('the buyer of a note (Formato e-CF v1.0, campos 38 y 40; R-03)', () => {
      /** A note without a buyer: `cites` is what it references, `corrects` the sale it is about. */
      const note = (cites: string, corrects?: EcfBuildContext['corrige'], codigoModificacion = '1') =>
        validator
          .validate(
            context({
              tipoECF: '34',
              eNCF: 'E340000000001',
              fechaVencimientoSecuencia: undefined,
              comprador: undefined,
              modifica: { eNCFModificado: cites, fechaEmisionModificado: '30-08-2026', codigoModificacion },
              corrige: corrects,
            }),
            1180)
          .map((issue) => issue.field);
      const BUYER = ['RNCComprador', 'RazonSocialComprador'];

      it('is not asked of one on a consumo that had none to name', () => {
        expect(note('E320000000009', { numero: 'E320000000009', montoTotal: 249_999.99 })).toEqual([]);
        expect(note('B0200000009', { numero: 'B0200000009', montoTotal: 300_000 })).toEqual([]);
      });

      it('is asked of one on a consumo of RD$250,000 or more, and on a crédito fiscal', () => {
        expect(note('E320000000009', { numero: 'E320000000009', montoTotal: 250_000 })).toEqual(BUYER);
        expect(note('E310000000009', { numero: 'E310000000009', montoTotal: 100 })).toEqual(BUYER);
      });

      it('goes by the sale, not by the paper note the e-CF replaces', () => {
        expect(note('B0400000002', { numero: 'E320000000001', montoTotal: 118 }, '4')).toEqual([]);
        expect(note('B0400000002', { numero: 'B0100000001', montoTotal: 118 }, '4')).toEqual(BUYER);
      });
    });

    it('rejects the old two- and four-digit territorial codes the schema does not have', () => {
      const issues = validator.validate(
        context({ emisor: { rnc: '131190316', razonSocial: 'ACME', direccion: 'Calle 1', municipio: '3201', provincia: '32' } }),
        1180);
      expect(issues.map((i) => i.field)).toEqual(expect.arrayContaining(['Municipio', 'Provincia']));
    });

    it('rejects a municipality that is not a coded value', () => {
      const issues = validator.validate(
        context({
          emisor: {
            rnc: '131190316', razonSocial: 'ACME', direccion: 'Calle 1',
            municipio: 'Santo Domingo Este', provincia: '320000',
          },
        }),
        1180);
      expect(issues.map((i) => i.field)).toContain('Municipio');
    });

    it('requires the buyer on a consumo above the DGII threshold', () => {
      const consumo = context({ tipoECF: '32', eNCF: 'E320000000001', comprador: undefined });
      expect(validator.validate(consumo, 100_000).map((i) => i.field)).not.toContain('RNCComprador');
      expect(validator.validate(consumo, 300_000).map((i) => i.field)).toContain('RNCComprador');
    });

    describe('a delivery free of charge (TipoPago 3, F-07)', () => {
      const gift = (overrides: Partial<EcfBuildContext> = {}) =>
        context({ tipoECF: '32', eNCF: 'E320000000001', fechaVencimientoSecuencia: undefined, tipoPago: '3', formasPago: undefined, ...overrides });

      it('passes on a factura de consumo with no form of payment', () => {
        expect(validator.validate(gift(), 1180)).toEqual([]);
      });

      it('is refused on a crédito fiscal: it is not valid for one', () => {
        const issues = validator.validate(gift({ tipoECF: '31', eNCF: 'E310000000001', fechaVencimientoSecuencia: '31-12-2027' }), 1180);
        expect(issues).toContainEqual({ field: 'TipoPago', messageKey: 'einvoicing.do.gratuitous_not_fiscal_credit' });
      });

      it('is refused with a form of payment nobody made', () => {
        const issues = validator.validate(gift({ formasPago: [{ forma: '01', monto: 1180 }] }), 1180);
        expect(issues).toContainEqual({ field: 'TablaFormasPago', messageKey: 'einvoicing.do.gratuitous_declares_no_payment' });
      });
    });

    it('rejects a payment breakdown that does not add up to the total', () => {
      const issues = validator.validate(context({ formasPago: [{ forma: '01', monto: 1 }] }), 1180);
      expect(issues.map((i) => i.field)).toContain('TablaFormasPago');
    });

    describe('the e-CF that replaces a serie B issued in contingency (Decreto 587-24, art. 41)', () => {
      const replacing = (eNCFModificado: string, codigoModificacion = '4', fechaEmisionModificado = '01-10-2026') =>
        context({ modifica: { eNCFModificado, fechaEmisionModificado, codigoModificacion } });

      it('passes an E31 citing the B01 it replaces with code 4', () => {
        expect(validator.validate(replacing('B0100000123'), 1180)).toEqual([]);
      });

      it('refuses one that cites a paper type other than its equivalent, or an e-CF', () => {
        for (const cited of ['B0200000123', 'E310000000009']) {
          expect(validator.validate(replacing(cited), 1180).map((i) => i.messageKey)).toContain(
            'einvoicing.do.replacement_must_cite_equivalent_paper_ncf',
          );
        }
      });

      it('refuses one without the date the paper NCF was issued on', () => {
        expect(validator.validate(replacing('B0100000123', '4', '2026-10-01'), 1180).map((i) => i.field)).toContain(
          'FechaNCFModificado',
        );
      });

      it('refuses any other reference on a document that is not a note', () => {
        expect(validator.validate(replacing('B0100000123', '3'), 1180).map((i) => i.messageKey)).toContain(
          'einvoicing.do.reference_on_invoice_must_be_replacement',
        );
      });
    });

    it('rejects a type that does not match the e-NCF it was drawn from', () => {
      const issues = validator.validate(context({ tipoECF: '32' }), 1180);
      expect(issues.map((i) => i.field)).toContain('eNCF');
    });
  });
});
