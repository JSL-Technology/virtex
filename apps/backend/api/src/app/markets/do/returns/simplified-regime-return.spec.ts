import type { ReturnAccountRecord, ReturnDataset, ReturnPurchaseRecord, ReturnSalesRecord, ReturnWithholdingSuffered, TaxpayerKindValue } from '../../contracts';
import { DO_FILINGS, simplifiedRegimeReturn } from './index';
import { personScale, simplifiedRegimeForm } from './simplified-regime-return';

/**
 * The annual RST return, against the worked examples of the DGII's own «Revista RST» and the boxes
 * of its four instructions (April 2026), archived in
 * `docs/fiscal/do-republica-dominicana/12-declaraciones/rst/`. What the DGII gives no example of is
 * computed by hand, beside each figure.
 */
describe('RST — borrador de la declaración anual (audit 2026-12-18, R-11)', () => {
  const COMPANY = '131246753';
  const PERSON = '00100000017';
  /** What each of these filers declared itself to be with its number (`organizations.taxpayer_kind`). */
  const kindOf = (taxId: string): TaxpayerKindValue => (taxId === PERSON ? 'individual' : 'company');

  const sale = (overrides: Partial<ReturnSalesRecord> = {}): ReturnSalesRecord => ({
    fiscalAttributes: { tipoIngreso: '01' },
    fiscalNumber: 'B0100000001',
    documentType: 'B01',
    issueDate: '2026-05-10',
    counterpartyTaxId: '101234563',
    counterpartyName: 'Cliente SRL',
    counterpartyDocumentType: null,
    counterpartyDocumentCountry: null,
    modifiedFiscalNumber: null,
    netAmount: 1000,
    taxAmount: 0,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 1000,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    withheldOn: null,
    settlement: { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
    annulled: false,
    annulmentCode: null,
    annulmentReason: null,
    origin: 'DOCUMENT',
    authority: 'NOT_ELECTRONIC',
    ...overrides,
  });
  const line = (base: number, service: boolean) => ({ treatment: 'EXEMPT' as const, rate: 0, base, tax: 0, service });
  const service = (netAmount: number, overrides: Partial<ReturnSalesRecord> = {}) => sale({ netAmount, total: netAmount, lines: [line(netAmount, true)], ...overrides });
  const goods = (netAmount: number, overrides: Partial<ReturnSalesRecord> = {}) => sale({ netAmount, total: netAmount, lines: [line(netAmount, false)], ...overrides });

  const purchase = (overrides: Partial<ReturnPurchaseRecord> = {}): ReturnPurchaseRecord => ({
    kind: 'bill',
    reference: 'CXP-1',
    supplierName: 'Suplidor SRL',
    supplierTaxId: '130862346',
    supplierTaxIdType: 'RNC',
    supplierTaxIdCountry: 'DO',
    supplierCountry: 'DO',
    fiscalNumber: 'B0100000101',
    withoutValidDocument: false,
    supplierDocumentNumber: null,
    modifiedFiscalNumber: null,
    date: '2026-03-10',
    paidOn: '2026-03-10',
    fiscalAttributes: { purchaseCategory: '09' },
    withholdingRegimeCodes: [],
    paymentFiscalCode: '02',
    servicesAmount: 0,
    goodsAmount: 1000,
    taxAmount: 180,
    taxWithheld: 0,
    taxProportional: 0,
    taxToCost: 180,
    incomeTaxWithheld: 0,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 1180,
    ...overrides,
  });

  const withholding = (overrides: Partial<ReturnWithholdingSuffered> = {}): ReturnWithholdingSuffered => ({
    payerTaxId: '401007378',
    payerTaxIdType: 'RNC',
    payerTaxIdCountry: 'DO',
    payerName: 'Ministerio',
    payerType: 'GOVERNMENT',
    fiscalNumber: 'B1500000001',
    issueDate: '2026-05-10',
    withheldOn: '2026-06-01',
    incomeTaxWithheld: 0,
    taxWithheld: 0,
    method: 'TRANSFER',
    reference: null,
    bankName: null,
    ...overrides,
  });

  interface Year {
    sales?: ReturnSalesRecord[];
    purchases?: ReturnPurchaseRecord[];
    foreign?: ReturnPurchaseRecord[];
    withholdings?: ReturnWithholdingSuffered[];
    accounts?: ReturnAccountRecord[];
    year?: number;
  }
  const dataset = (taxId: string, regimenTributario: string, facts: Year = {}, taxpayerKind = kindOf(taxId)): ReturnDataset => {
    const year = facts.year ?? 2026;
    return {
      filer: { taxId, legalName: 'Contribuyente RST', country: 'DO', taxpayerKind, fiscalProfile: { regimenTributario } },
      period: { year, month: 12, from: `${year}-01-01`, to: `${year}-12-31` },
      sales: async () => facts.sales ?? [],
      purchases: async () => facts.purchases ?? [],
      foreignPurchases: async () => facts.foreign ?? [],
      accounts: async () => facts.accounts ?? [],
      journals: async () => [],
      payslips: async () => [],
      employeeEvents: async () => [],
      withholdingsSuffered: async () => facts.withholdings ?? [],
    } as ReturnDataset;
  };

  const draft = async (taxId: string, regime: string, facts: Year = {}, options: Record<string, string> = {}) => {
    const result = await simplifiedRegimeReturn.build(dataset(taxId, regime, facts), options);
    if (!result.file) throw new Error(`refused: ${result.refusal?.messageKey}`);
    const boxes = new Map<number, string>();
    const instalments: string[] = [];
    for (const row of result.file.split('\r\n')) {
      const box = /^(\d+)\|[^|]*\|([\d.-]+)\|/.exec(row);
      if (box) boxes.set(Number(box[1]), box[2]);
      const instalment = /^\d\.ª\|[^|]*\|([\d.]+)$/.exec(row);
      if (instalment) instalments.push(instalment[1]);
    }
    return { file: result.file, boxes, instalments };
  };

  describe('which form', () => {
    const form = (taxId: string, regimenTributario: string, taxpayerKind = kindOf(taxId)) =>
      simplifiedRegimeForm({ taxId, legalName: '', country: 'DO', taxpayerKind, fiscalProfile: { regimenTributario } });

    it('follows the modality and whether it is a person or a company', () => {
      expect(form(PERSON, 'RST_INGRESOS')).toBe('RS1');
      expect(form(COMPANY, 'RST_INGRESOS')).toBe('RS2');
      expect(form(PERSON, 'RST_COMPRAS')).toBe('RS3');
      expect(form(COMPANY, 'RST_COMPRAS')).toBe('RS3');
      expect(form(COMPANY, 'RST_AGROPECUARIO')).toBe('RS4');
      expect(form(COMPANY, 'ORDINARIO')).toBeNull();
    });

    it('reads whether it is a person from what the company declared, not from its number (L-8c)', () => {
      // The same eleven digits, declared by a company and by a person: the form follows the
      // declaration. It used to follow the number's length, so a company was never an RS2 by
      // mistake only because no company happened to type eleven digits.
      expect(form(PERSON, 'RST_INGRESOS', 'company')).toBe('RS2');
      expect(form(COMPANY, 'RST_INGRESOS', 'individual')).toBe('RS1');
    });

    it('is one of the Dominican filings, offered only to who is under the regime, closing in December', () => {
      expect(DO_FILINGS).toContain(simplifiedRegimeReturn);
      expect(simplifiedRegimeReturn.closingMonths).toEqual([12]);
      expect(simplifiedRegimeReturn.concerns?.(dataset(COMPANY, 'RST_COMPRAS').filer)).toBe(true);
      expect(simplifiedRegimeReturn.concerns?.(dataset(COMPANY, 'ORDINARIO').filer)).toBe(false);
      expect(simplifiedRegimeReturn.fileName(dataset(PERSON, 'RST_INGRESOS').period, { filer: dataset(PERSON, 'RST_INGRESOS').filer, options: {} })).toBe(
        'RST-RS1_borrador_2026.txt',
      );
    });

    it('asks each form for its own figures only', () => {
      const asked = (taxId: string, regime: string) =>
        (simplifiedRegimeReturn.options ?? []).filter((option) => option.concerns?.(dataset(taxId, regime).filer)).map((option) => option.name);
      expect(asked(COMPANY, 'RST_INGRESOS')).toEqual(['gananciaCapital', 'interesesFinancieros', 'dividendos', 'anticiposPagados']);
      expect(asked(COMPANY, 'RST_COMPRAS')).toEqual([
        'margenBruto', 'porcentajeGravadoItbis', 'otrasCompras', 'comprasSubasta', 'gananciaCapital', 'anticiposPagados', 'otrasRetenciones',
      ]);
      // Salaries and what an employer did not withhold are a person's.
      expect(asked(PERSON, 'RST_COMPRAS')).toEqual(expect.arrayContaining(['salarios', 'ajusteEmpleadores']));
      expect(asked(PERSON, 'RST_INGRESOS')).toEqual(expect.arrayContaining(['exencionUsada', 'gastosEducativos', 'ingresosExentos']));
      expect(asked(PERSON, 'RST_INGRESOS')).not.toContain('margenBruto');
    });
  });

  describe('refuses', () => {
    const refusal = async (data: ReturnDataset, options: Record<string, string> = {}) => (await simplifiedRegimeReturn.build(data, options)).refusal;

    it('a company under the ordinary regime', async () => {
      expect(await refusal(dataset(COMPANY, 'ORDINARIO'))).toEqual({ messageKey: 'returns.do.rst_not_under_regime' });
    });

    it('a tax id that is not a Dominican one', async () => {
      expect(await refusal(dataset('123', 'RST_INGRESOS'))).toEqual({ messageKey: 'returns.do.rst_tax_id_invalid', params: { taxId: '123' } });
    });

    it('a number that is not the document of what the company declared itself to be (L-8c)', async () => {
      // A valid cédula, declared by a company: a company is identified by its RNC.
      expect(await refusal(dataset(PERSON, 'RST_INGRESOS', {}, 'company'))).toEqual({
        messageKey: 'returns.do.rst_tax_id_invalid',
        params: { taxId: PERSON },
      });
      expect(await refusal(dataset(COMPANY, 'RST_INGRESOS', {}, 'individual'))).toEqual({
        messageKey: 'returns.do.rst_tax_id_invalid',
        params: { taxId: COMPANY },
      });
    });

    it('a year before the regime existed, and 2027, whose scale Ley 30-26 replaced', async () => {
      for (const year of [2018, 2027]) {
        expect(await refusal(dataset(COMPANY, 'RST_INGRESOS', { year }))).toEqual({
          messageKey: 'returns.do.rst_year_not_covered',
          params: { year, first: 2019, last: 2026 },
        });
      }
    });

    it('more non-agricultural sales than goods were sold', async () => {
      expect(await refusal(dataset(COMPANY, 'RST_AGROPECUARIO', { sales: [goods(1000)] }), { tasaEfectiva: '1', ventasNoAgropecuarias: '1500.00' })).toEqual({
        messageKey: 'returns.do.rst_non_agricultural_exceeds_sales',
        params: { stated: 1500, sales: 1000 },
      });
    });
  });

  describe('RS1 — persona física, por ingresos', () => {
    it('is the DGII\'s own example: RD$2,000,000 of professional fees', async () => {
      const { boxes, instalments } = await draft(PERSON, 'RST_INGRESOS', { sales: [service(2_000_000)] });
      expect(boxes.get(2)).toBe('2000000.00');
      expect(boxes.get(8)).toBe('2000000.00');
      expect(boxes.get(16)).toBe('1200000.00');
      expect(boxes.get(17)).toBe('416220.00');
      expect(boxes.get(19)).toBe('783780.00');
      // 79,776.00 + 25 % of (1,200,000 − 867,123) = 162,995.25. The Revista prints 162,995.40, fifteen
      // cents over what its own published scale gives; the draft follows the scale.
      expect(boxes.get(20)).toBe('162995.25');
      expect(boxes.get(28)).toBe('162995.25');
      expect(instalments).toEqual(['81497.63', '81497.62']);
    });

    it('taxes from the first peso the income of who spent the exención on salaries, and caps education', async () => {
      const { boxes, file } = await draft(
        PERSON,
        'RST_INGRESOS',
        { sales: [service(500_000)] },
        { exencionUsada: '416220.00', gastosEducativos: '50000.00', salarios: '600000.00' },
      );
      expect(boxes.get(9)).toBe('600000.00');
      expect(boxes.get(16)).toBe('300000.00');
      expect(boxes.get(17)).toBe('0.00');
      // 10 % of 300,000 is under 25 % of the exención (104,055).
      expect(boxes.get(18)).toBe('30000.00');
      expect(boxes.get(19)).toBe('270000.00');
      // 270,000 above the exención: 15 % of 208,109 + 20 % of 61,891 on the scale's published 31,216.
      expect(boxes.get(20)).toBe('43594.20');
      expect(file).toContain('superan el tope de la casilla 18');
    });

    it('splits the income by its kind, subtracts the notes and leaves an asset sale to the capital gain', async () => {
      const { boxes, file } = await draft(PERSON, 'RST_INGRESOS', {
        sales: [
          sale({ netAmount: 1000, lines: [line(600, true), line(400, false)] }),
          service(200, { fiscalNumber: 'B0400000001', documentType: 'B04' }),
          service(300, { fiscalNumber: 'B1600000001', documentType: 'B16' }),
          service(700, { fiscalNumber: 'B0100000002', fiscalAttributes: { tipoIngreso: '04' } }),
          goods(50, { fiscalNumber: 'B0100000003', fiscalAttributes: { tipoIngreso: '06' } }),
          goods(9000, { fiscalNumber: 'B0100000004', fiscalAttributes: { tipoIngreso: '05' } }),
          service(5000, { fiscalNumber: 'B0100000005', annulled: true }),
        ],
      });
      expect([1, 2, 3, 6, 7, 8].map((box) => boxes.get(box))).toEqual(['400.00', '400.00', '700.00', '300.00', '50.00', '1850.00']);
      expect(file).toContain('Comprobantes: B0100000004.');
    });

    it('credits what customers withheld, the State apart, and nothing beyond the tax', async () => {
      const { boxes } = await draft(
        PERSON,
        'RST_INGRESOS',
        {
          sales: [service(2_000_000)],
          withholdings: [withholding({ incomeTaxWithheld: 50_000 }), withholding({ payerType: 'COMPANY', payerName: 'Cliente SRL', incomeTaxWithheld: 90_000 })],
        },
        { otrasRetenciones: '30000.00', anticiposPagados: '1000.00' },
      );
      expect(boxes.get(24)).toBe('1000.00');
      expect(boxes.get(25)).toBe('120000.00');
      expect(boxes.get(26)).toBe('50000.00');
      // 162,995.25 − 171,000: nothing to pay, and no credit for later years (art. 22, párrafo V).
      expect(boxes.get(28)).toBe('0.00');
    });

    it('names the ITBIS no customer withheld: this modality has no box to pay it (art. 16)', async () => {
      const billed = service(1000, { taxAmount: 180, total: 1180 });
      expect((await draft(PERSON, 'RST_INGRESOS', { sales: [billed] })).file).toContain('Facturaste 180.00 de ITBIS que tus clientes no te retuvieron');
      expect((await draft(PERSON, 'RST_INGRESOS', { sales: [{ ...billed, taxWithheld: 180 }] })).file).not.toContain('Facturaste');
    });

    it('warns about the rent whose withholding is a final payment since Ley 30-26', async () => {
      const rent = service(10_000, { fiscalAttributes: { tipoIngreso: '04' }, incomeTaxWithheld: 1500 });
      expect((await draft(PERSON, 'RST_INGRESOS', { sales: [rent] })).file).toContain('incluye 10000.00 de alquileres con ISR retenido');
    });
  });

  describe('RS2 — sociedad, por ingresos', () => {
    it('is the DGII\'s own example: 7 % of RD$2,000,000, in four instalments', async () => {
      const { boxes, instalments } = await draft(COMPANY, 'RST_INGRESOS', { sales: [service(1_500_000), goods(500_000, { fiscalNumber: 'B0100000002' })] });
      expect([boxes.get(1), boxes.get(2), boxes.get(7)]).toEqual(['500000.00', '1500000.00', '2000000.00']);
      expect(boxes.get(13)).toBe('140000.00');
      expect(boxes.get(19)).toBe('140000.00');
      expect(instalments).toEqual(['35000.00', '35000.00', '35000.00', '35000.00']);
    });

    it('taxes the capital gain at 27 % and credits only what the State withheld', async () => {
      const { boxes, file } = await draft(
        COMPANY,
        'RST_INGRESOS',
        { sales: [service(100_000)], withholdings: [withholding({ incomeTaxWithheld: 5000 }), withholding({ payerType: 'COMPANY', incomeTaxWithheld: 700 })] },
        { gananciaCapital: '10000.00', interesesFinancieros: '300.00' },
      );
      expect(boxes.get(12)).toBe('110300.00');
      expect([boxes.get(13), boxes.get(14), boxes.get(15)]).toEqual(['7000.00', '2700.00', '9700.00']);
      expect(boxes.get(19)).toBe('4700.00');
      expect(file).toContain('Clientes no estatales te retuvieron 700.00 de ISR');
    });
  });

  describe('RS3 — por compras', () => {
    it('is the DGII\'s own example: the colmado «La Economía», a company', async () => {
      const { boxes, instalments } = await draft(
        COMPANY,
        'RST_COMPRAS',
        { purchases: [purchase({ goodsAmount: 5_875_274.96 })] },
        { margenBruto: '6.19', porcentajeGravadoItbis: '100' },
      );
      expect(boxes.get(7)).toBe('5875274.96');
      expect(boxes.get(9)).toBe('6238954.48');
      expect(boxes.get(12)).toBe('363679.52');
      expect(boxes.get(16)).toBe('98193.47');
      expect(boxes.get(17)).toBe('65462.31');
      expect(boxes.get(25)).toBe('163655.78');
      // The Revista rounds each to 40,913.94; the last one carries the two cents that do not divide.
      expect(instalments).toEqual(['40913.95', '40913.95', '40913.95', '40913.93']);
    });

    it('taxes a person by the scale without the exención, and the ITBIS on the taxed share only', async () => {
      const { boxes } = await draft(
        PERSON,
        'RST_COMPRAS',
        { purchases: [purchase({ goodsAmount: 10_000_000 })] },
        { margenBruto: '7', porcentajeGravadoItbis: '60' },
      );
      expect(boxes.get(12)).toBe('700000.00');
      // 93,649.35 + 20 % of (700,000 − 624,329) = 108,783.55
      expect(boxes.get(16)).toBe('108783.55');
      expect(boxes.get(15)).toBe('420000.00');
      expect(boxes.get(17)).toBe('75600.00');
    });

    it('counts the year\'s own purchases once: goods, services apart, imports, and the notes against them', async () => {
      const { boxes } = await draft(
        COMPANY,
        'RST_COMPRAS',
        {
          purchases: [
            purchase({ goodsAmount: 1000 }),
            purchase({ kind: 'credit_note', reference: 'NC-1', fiscalNumber: 'B0400000101', goodsAmount: 100 }),
            purchase({ reference: 'LUZ', servicesAmount: 250, goodsAmount: 0 }),
            // Last year's, back only for what was withheld when it was paid.
            purchase({ reference: 'CXP-9', date: '2025-12-20', paidOn: '2026-01-10', goodsAmount: 9999 }),
            // Abroad with an E47: it is in both lists, and counts as an import.
            purchase({ reference: 'EXT-1', supplierCountry: 'US', fiscalNumber: 'E470000000001', goodsAmount: 400 }),
          ],
          foreign: [purchase({ reference: 'EXT-1', supplierCountry: 'US', fiscalNumber: 'E470000000001', goodsAmount: 400 })],
        },
        { margenBruto: '10', porcentajeGravadoItbis: '0', comprasSubasta: '50.00', otrasCompras: '25.00' },
      );
      expect([1, 2, 3, 4, 5, 6, 7].map((box) => boxes.get(box))).toEqual(['900.00', '400.00', '250.00', '1550.00', '25.00', '50.00', '1375.00']);
      expect(boxes.get(12)).toBe('137.50');
    });

    it('credits both taxes the State withheld, and names the sales that would exclude it (art. 13, lit. h)', async () => {
      const { boxes, file } = await draft(
        COMPANY,
        'RST_COMPRAS',
        { purchases: [purchase({ goodsAmount: 1000 })], sales: [goods(1500)], withholdings: [withholding({ incomeTaxWithheld: 5, taxWithheld: 7 })] },
        { margenBruto: '10', porcentajeGravadoItbis: '100' },
      );
      expect(boxes.get(23)).toBe('12.00');
      // 1,500 is over 110 % of the 1,100 estimated.
      expect(file).toContain('superan en más de 10 % los ingresos estimados');
    });
  });

  describe('RS4 — sector agropecuario', () => {
    it('applies the effective rate to the agricultural income, payable in two', async () => {
      const { boxes, instalments } = await draft(PERSON, 'RST_AGROPECUARIO', { sales: [goods(2_000_000)] }, { tasaEfectiva: '0.62' });
      expect(boxes.get(1)).toBe('2000000.00');
      expect(boxes.get(14)).toBe('12400.00');
      expect(boxes.get(23)).toBe('12400.00');
      expect(instalments).toEqual(['6200.00', '6200.00']);
    });

    it('taxes the rest at the general rate: 27 % of a company, the scale for a person', async () => {
      const year = { sales: [goods(1_000_000), service(100_000, { fiscalNumber: 'B0100000002' })] };
      const options = { tasaEfectiva: '1.55', ventasNoAgropecuarias: '200000.00' };
      const company = (await draft(COMPANY, 'RST_AGROPECUARIO', year, options)).boxes;
      expect([company.get(1), company.get(9), company.get(10), company.get(11)]).toEqual(['800000.00', '200000.00', '100000.00', '300000.00']);
      expect([company.get(14), company.get(15)]).toEqual(['12400.00', '81000.00']);
      const person = (await draft(PERSON, 'RST_AGROPECUARIO', year, options)).boxes;
      expect(person.get(15)).toBe('45000.00');
    });
  });

  describe('the limits of the regime', () => {
    const file = async (amount: number, year = 2026) => (await draft(COMPANY, 'RST_INGRESOS', { sales: [service(amount)], year })).file;

    it('says nothing under it, warns over it, and says the DGII excludes from 5 % over', async () => {
      expect(await file(12_068_181.09)).not.toContain('superan el límite');
      expect(await file(12_100_000)).toContain('El exceso es menor de 5 %');
      expect(await file(12_700_000)).toContain('la DGII excluye del régimen');
    });

    it('says it does not check a year whose resolution it does not hold', async () => {
      expect(await file(1000, 2025)).toContain('El límite de ingresos del RST para 2025 no se comprueba aquí');
    });
  });

  it('compares the comprobantes with the books', async () => {
    const revenue = { code: '4101', name: 'Ventas', nature: 'CREDIT', groupingCode: null, openingBalance: 0, debit: 0, credit: 1200, closingBalance: -1200, type: 'REVENUE' } as ReturnAccountRecord;
    expect((await draft(COMPANY, 'RST_INGRESOS', { sales: [service(1000)], accounts: [revenue] })).file).toContain(
      'Los libros registran ingresos por 1200.00 y los comprobantes del ejercicio suman 1000.00',
    );
  });

  it('names the figures only the taxpayer holds that were not stated', async () => {
    expect((await draft(COMPANY, 'RST_INGRESOS', { sales: [service(1000)] })).file).toContain('No indicaste, y van en cero: la ganancia de capital; los intereses');
    const every = { gananciaCapital: '0.00', interesesFinancieros: '0.00', dividendos: '0.00', anticiposPagados: '0.00' };
    expect((await draft(COMPANY, 'RST_INGRESOS', { sales: [service(1000)] }, every)).file).not.toContain('No indicaste');
  });

  it('applies the brackets the RS1 prints', () => {
    expect(personScale(416_220)).toBe(0);
    expect(personScale(624_329)).toBe(31_216.35);
    expect(personScale(867_123)).toBe(79_774.8);
    expect(personScale(1_867_123)).toBe(329_776);
  });
});
