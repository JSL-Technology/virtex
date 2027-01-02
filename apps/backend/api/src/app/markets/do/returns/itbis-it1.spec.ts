import type { MarketReturnResult, ReturnDataset, ReturnPurchaseRecord, ReturnSalesLine, ReturnSalesRecord, ReturnWithholdingSuffered } from '../../contracts';
import { DO_FILINGS, itbisIt1 } from './index';

/**
 * The IT-1 draft, against figures worked out by hand from the DGII's «Instructivo Llenado del
 * Formulario IT-1 2020» (same numbering and formulas as the 2019 one): every expected value below is the instructivo's formula applied to the
 * period described, written independently of the generator.
 */
describe('IT-1 — borrador de la declaración del ITBIS y su Anexo A', () => {
  const period = { year: 2026, month: 8, from: '2026-08-01', to: '2026-08-31' };

  /** What a customer withheld when it paid, on a receipt of the period. */
  const withholding = (overrides: Partial<ReturnWithholdingSuffered> = {}): ReturnWithholdingSuffered => ({
    payerTaxId: '101234563',
    payerTaxIdType: 'RNC',
    payerTaxIdCountry: 'DO',
    payerName: 'Cliente SRL',
    payerType: 'COMPANY',
    fiscalNumber: 'E310000000001',
    issueDate: '2026-08-15',
    withheldOn: '2026-08-20',
    incomeTaxWithheld: 0,
    taxWithheld: 54,
    method: 'TRANSFER',
    reference: null,
    bankName: null,
    ...overrides,
  });

  /** The receipts of the period behind what its sales say was withheld. */
  const receiptsOf = (sales: readonly ReturnSalesRecord[]) =>
    sales
      .filter((sale) => sale.taxWithheld > 0 && sale.withheldOn && sale.withheldOn <= period.to)
      .map(({ fiscalNumber, issueDate, taxWithheld, withheldOn }) => withholding({ fiscalNumber, issueDate, taxWithheld, withheldOn: withheldOn as string }));

  const dataset = (
    sales: readonly ReturnSalesRecord[],
    purchases: readonly ReturnPurchaseRecord[] = [],
    withholdings: readonly ReturnWithholdingSuffered[] = receiptsOf(sales),
  ): ReturnDataset => ({
    filer: { taxId: '131-19031-6', legalName: 'Mi Empresa SRL', country: 'DO', taxpayerKind: 'company', fiscalProfile: { tipoIngreso: '01' } },
    period,
    sales: async () => sales,
    purchases: async () => purchases,
    foreignPurchases: async () => [],
    accounts: async () => [],
    journals: async () => [],
    payslips: async () => [],
    employeeEvents: async () => [],
    withholdingsSuffered: async () => withholdings,
  });

  const line = (overrides: Partial<ReturnSalesLine> = {}): ReturnSalesLine => ({
    treatment: 'TAXED',
    rate: 0.18,
    base: 1000,
    tax: 180,
    service: false,
    ...overrides,
  });

  const NO_SETTLEMENT = { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 };
  const sale = (overrides: Partial<ReturnSalesRecord> = {}): ReturnSalesRecord => ({
    // What the comprobante declared when it was issued (F-06): an ordinary operations sale.
    fiscalAttributes: { tipoIngreso: '01' },
    fiscalNumber: 'E310000000001',
    documentType: 'E31',
    issueDate: '2026-08-15',
    counterpartyTaxId: '101234563',
    counterpartyDocumentType: null,
    counterpartyDocumentCountry: null,
    counterpartyName: 'Cliente SRL',
    modifiedFiscalNumber: null,
    netAmount: 1000,
    taxAmount: 180,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 1180,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    withheldOn: null,
    settlement: { ...NO_SETTLEMENT, cash: 1180 },
    annulled: false,
    annulmentCode: null,
    annulmentReason: null,
    origin: 'DOCUMENT',
    authority: 'ACCEPTED',
    lines: [line()],
    lateCreditNote: false,
    ...overrides,
  });

  const purchase = (overrides: Partial<ReturnPurchaseRecord> = {}): ReturnPurchaseRecord => ({
    kind: 'bill',
    reference: 'CXP-1',
    supplierName: 'Suplidor SRL',
    supplierTaxId: '130862346',
    supplierTaxIdType: 'RNC',
    supplierTaxIdCountry: 'DO',
    supplierCountry: 'DO',
    fiscalNumber: 'E310000000101',
    withoutValidDocument: false,
    supplierDocumentNumber: null,
    modifiedFiscalNumber: null,
    date: '2026-08-10',
    paidOn: '2026-08-10',
    fiscalAttributes: { purchaseCategory: '09' },
    withholdingRegimeCodes: [],
    paymentFiscalCode: '02',
    servicesAmount: 0,
    goodsAmount: 1000,
    taxAmount: 180,
    taxWithheld: 0,
    taxProportional: 0,
    taxToCost: 0,
    incomeTaxWithheld: 0,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 1180,
    ...overrides,
  });

  /** A month with every kind of operation the generator classifies. */
  const SALES: readonly ReturnSalesRecord[] = [
    // A crédito fiscal at 18 %, paid cash.
    sale(),
    // A factura de consumo: a service at 16 % and an exempt good, paid by card.
    sale({
      fiscalNumber: 'E320000000001',
      documentType: 'E32',
      netAmount: 500,
      taxAmount: 32,
      total: 532,
      settlement: { ...NO_SETTLEMENT, card: 532 },
      lines: [line({ rate: 0.16, base: 200, tax: 32, service: true }), line({ treatment: 'EXEMPT', rate: 0, base: 300, tax: 0 })],
    }),
    // An export: goods and services, zero-rated.
    sale({
      fiscalNumber: 'E460000000001',
      documentType: 'E46',
      netAmount: 2000,
      taxAmount: 0,
      total: 2000,
      settlement: { ...NO_SETTLEMENT, transfer: 2000 },
      lines: [line({ treatment: 'ZERO_RATED', rate: 0, base: 1500, tax: 0 }), line({ treatment: 'ZERO_RATED', rate: 0, base: 500, tax: 0, service: true })],
    }),
    // A sale to a special regime, on credit.
    sale({
      fiscalNumber: 'E440000000001',
      documentType: 'E44',
      netAmount: 400,
      taxAmount: 0,
      total: 400,
      settlement: { ...NO_SETTLEMENT, credit: 400 },
      lines: [line({ treatment: 'EXEMPT', rate: 0, base: 400, tax: 0 })],
    }),
    // A credit note within thirty days of the first sale: it reduces the 18 %.
    sale({
      fiscalNumber: 'E340000000001',
      documentType: 'E34',
      modifiedFiscalNumber: 'E310000000001',
      netAmount: 100,
      taxAmount: 18,
      total: 118,
      settlement: { ...NO_SETTLEMENT },
      lines: [line({ base: 100, tax: 18 })],
    }),
    // A credit note past thirty days: the price only, the sale stays taxed.
    sale({
      fiscalNumber: 'E340000000002',
      documentType: 'E34',
      modifiedFiscalNumber: 'E310000000009',
      netAmount: 50,
      taxAmount: 0,
      total: 50,
      settlement: { ...NO_SETTLEMENT },
      lines: [line({ treatment: 'EXEMPT', rate: 0, base: 50, tax: 0 })],
      lateCreditNote: true,
    }),
    // A sale to the State, which withheld the ITBIS when it paid.
    sale({
      fiscalNumber: 'E450000000001',
      documentType: 'E45',
      taxWithheld: 180,
      withheldOn: '2026-08-20',
      settlement: { ...NO_SETTLEMENT, transfer: 1180 },
    }),
    // Annulled: the 608's, not a sale.
    sale({ fiscalNumber: 'E310000000002', annulled: true }),
  ];

  const PURCHASES: readonly ReturnPurchaseRecord[] = [
    // Goods, all deductible.
    purchase(),
    // A professional service from a company: 30 % withheld (NG 02-05); part of its ITBIS to cost and
    // part subject to proportionality.
    purchase({
      reference: 'CXP-2',
      fiscalNumber: 'E310000000102',
      servicesAmount: 500,
      goodsAmount: 0,
      taxAmount: 90,
      taxToCost: 10,
      taxProportional: 20,
      taxWithheld: 27,
      paidOn: '2026-08-12',
      fiscalAttributes: { purchaseCategory: '02', withholdingServiceCategory: 'PROFESSIONAL' },
    }),
    // Goods from an informal supplier, on a comprobante de compras: all the ITBIS withheld.
    purchase({
      reference: 'CXP-3',
      fiscalNumber: 'E410000000001',
      supplierTaxId: '00114272360',
      goodsAmount: 100,
      taxAmount: 18,
      taxWithheld: 18,
      paidOn: '2026-08-05',
    }),
    // The first supplier's credit note.
    purchase({ kind: 'credit_note', reference: 'NC-1', fiscalNumber: 'E340000000101', modifiedFiscalNumber: 'E310000000101', goodsAmount: 100, taxAmount: 18, paidOn: null }),
    // Services from a special-regime supplier, without ITBIS.
    purchase({ reference: 'CXP-5', fiscalNumber: 'E440000000101', servicesAmount: 300, goodsAmount: 0, taxAmount: 0 }),
  ];

  /** The draft's boxes by section: `A11` is the Anexo's box 11, `I11` the IT-1's. */
  const boxesOf = (file: string): Map<string, string[]> => {
    const boxes = new Map<string, string[]>();
    let section = '';
    for (const row of file.split('\r\n')) {
      if (row.startsWith('ANEXO A')) section = 'A';
      else if (row.startsWith('IT-1')) section = 'I';
      const match = /^(\d+)\|[^|]*\|(.*)$/.exec(row);
      if (match && section) boxes.set(`${section}${match[1]}`, match[2].split('|'));
    }
    return boxes;
  };

  const build = async (
    sales: readonly ReturnSalesRecord[],
    purchases: readonly ReturnPurchaseRecord[] = [],
    options: Record<string, string> = {},
    withholdings?: readonly ReturnWithholdingSuffered[],
  ) => {
    const result: MarketReturnResult = await itbisIt1.build(dataset(sales, purchases, withholdings), options);
    if (!result.file) throw new Error(`refused: ${result.refusal?.messageKey}`);
    return { file: result.file, boxes: boxesOf(result.file) };
  };

  it('is one of the Dominican filings, untracked: it is typed into the OFV, not uploaded', () => {
    expect(DO_FILINGS).toContain(itbisIt1);
    expect(itbisIt1.tracked).toBe(false);
    expect(itbisIt1.fileName(period)).toBe('IT-1_borrador_202608.txt');
  });

  it('counts the comprobantes by type, and adds back the late credit note (Anexo A, II)', async () => {
    const { boxes } = await build(SALES);
    expect(boxes.get('A1')).toEqual(['1', '1000.00']);
    expect(boxes.get('A2')).toEqual(['1', '500.00']);
    expect(boxes.get('A4')).toEqual(['2', '150.00']);
    expect(boxes.get('A6')).toEqual(['1', '400.00']);
    expect(boxes.get('A7')).toEqual(['1', '1000.00']);
    expect(boxes.get('A8')).toEqual(['1', '2000.00']);
    expect(boxes.get('A9')).toEqual(['1', '50.00']);
    // 1000 + 500 − 150 + 400 + 1000 + 2000 + 50
    expect(boxes.get('A11')).toEqual(['', '4800.00']);
    expect(boxes.get('A43')).toEqual(['50.00']);
  });

  it('totals what was paid with, taxes included, leaving the credit notes out (Anexo A, III and IV)', async () => {
    const { boxes } = await build(SALES);
    expect(boxes.get('A12')).toEqual(['1180.00']);
    expect(boxes.get('A13')).toEqual(['3180.00']);
    expect(boxes.get('A14')).toEqual(['532.00']);
    expect(boxes.get('A15')).toEqual(['400.00']);
    expect(boxes.get('A19')).toEqual(['5292.00']);
    expect(boxes.get('A20')).toEqual(['4800.00']);
    expect(boxes.get('A26')).toEqual(['4800.00']);
  });

  it('credits the State’s withholding in box 31 (Anexo A, V)', async () => {
    const { boxes } = await build(SALES);
    expect(boxes.get('A29')).toEqual(['0.00']);
    expect(boxes.get('A31')).toEqual(['180.00']);
    expect(boxes.get('A33')).toEqual(['180.00']);
  });

  describe('what customers withheld when they paid (Anexo A, boxes 29 and 31)', () => {
    const july = { issueDate: '2026-07-10', withheldOn: '2026-08-05' };

    it('counts it in the month of the receipt, though the comprobante is of an earlier one, and says which', async () => {
      const { boxes, file } = await build([sale()], [], {}, [
        withholding({ ...july, fiscalNumber: 'E310000000088', taxWithheld: 54 }),
        withholding({ ...july, fiscalNumber: 'E450000000007', taxWithheld: 90 }),
        // A comprobante with no number of its own, paid by an entity of the State.
        withholding({ ...july, fiscalNumber: null, payerType: 'GOVERNMENT', taxWithheld: 10 }),
        // Income tax alone is not ITBIS.
        withholding({ ...july, fiscalNumber: 'E310000000089', taxWithheld: 0, incomeTaxWithheld: 100 }),
      ]);
      expect(boxes.get('A29')).toEqual(['54.00']);
      expect(boxes.get('A31')).toEqual(['100.00']);
      expect(boxes.get('A33')).toEqual(['154.00']);
      expect(boxes.get('I30')).toEqual(['154.00']);
      expect(file).toContain('incluyen 154.00 de ITBIS que los clientes retuvieron en este período al pagar comprobantes de meses anteriores: E310000000088, E450000000007, —.');
      expect(file).not.toContain('E310000000089');
      expect(file).not.toContain('se suma a mano');
    });

    it('leaves for its own month what is withheld later, also when an invoice is paid in two parts', async () => {
      // 180 withheld in all: 54 on a receipt of August, the rest on one of September.
      const { boxes, file } = await build([sale({ taxWithheld: 180, withheldOn: '2026-09-04' })], [], {}, [withholding({ taxWithheld: 54 })]);
      expect(boxes.get('A29')).toEqual(['54.00']);
      expect(file).toContain('cobrado después de él (126.00)');
      expect(file).not.toContain('meses anteriores');
    });
  });

  it('splits the operations from the lines: exports, exempt, by destination and by rate (IT-1, II)', async () => {
    const { boxes } = await build(SALES);
    expect(boxes.get('I1')).toEqual(['4800.00']);
    expect(boxes.get('I2')).toEqual(['1500.00']);
    expect(boxes.get('I3')).toEqual(['500.00']);
    expect(boxes.get('I4')).toEqual(['300.00']);
    expect(boxes.get('I5')).toEqual(['400.00']);
    expect(boxes.get('I9')).toEqual(['2700.00']);
    expect(boxes.get('I10')).toEqual(['2100.00']);
    // 1000 − 100 (the timely note) + 1000 (the State's): the late note reduces no rate.
    expect(boxes.get('I11')).toEqual(['1900.00']);
    expect(boxes.get('I12')).toEqual(['200.00']);
    expect(boxes.get('I16')).toEqual(['342.00']);
    expect(boxes.get('I17')).toEqual(['32.00']);
    expect(boxes.get('I21')).toEqual(['374.00']);
  });

  it('declares the ITBIS of a delivery free of charge: the transfer is taxed (Ley 11-92, art. 336.2; F-07)', async () => {
    const gift = sale({
      fiscalNumber: 'E320000000009',
      documentType: 'E32',
      counterpartyTaxId: null,
      settlement: { ...NO_SETTLEMENT, other: 1180 },
    });
    const { boxes } = await build([gift]);
    expect(boxes.get('A2')).toEqual(['1', '1000.00']);
    // Paid by no method: «otras formas de venta», never cash or credit.
    expect(boxes.get('A12')).toEqual(['0.00']);
    expect(boxes.get('A15')).toEqual(['0.00']);
    expect(boxes.get('A18')).toEqual(['1180.00']);
    expect(boxes.get('I11')).toEqual(['1000.00']);
    expect(boxes.get('I16')).toEqual(['180.00']);
    expect(boxes.get('I21')).toEqual(['180.00']);
  });

  it('classifies the ITBIS paid and applies the proportionality coefficient (Anexo A, IX)', async () => {
    const { boxes } = await build(SALES, PURCHASES);
    expect(boxes.get('A44')).toEqual(['300.00']);
    expect(boxes.get('A47')).toEqual(['0.00', '10.00', '0.00', '10.00']);
    // Deductible: goods 180 + 18 − 18, services 90 − 10 − 20. Taxed sales are 1900 of goods and
    // 200 of services, so rows 50 and 51 take 19/21 and 2/21 of each column.
    expect(boxes.get('A50')).toEqual(['162.86', '54.29', '0.00', '217.15']);
    expect(boxes.get('A51')).toEqual(['17.14', '5.71', '0.00', '22.85']);
    expect(boxes.get('A52')).toEqual(['180.00', '60.00', '0.00', '240.00']);
    expect(boxes.get('A53')).toEqual(['0.00', '20.00', '0.00', '20.00']);
    // (1500 + 400 + 2100) / 4800 × 100
    expect(boxes.get('A54')).toEqual(['83.33']);
    expect(boxes.get('A55')).toEqual(['0.00', '16.67', '0.00', '16.67']);
    expect(boxes.get('A56')).toEqual(['180.00', '76.67', '0.00', '256.67']);
  });

  it('liquidates the ITBIS and carries the balance in favour (IT-1, III to V)', async () => {
    const { boxes } = await build(SALES, PURCHASES);
    expect(boxes.get('I22')).toEqual(['180.00']);
    expect(boxes.get('I23')).toEqual(['76.67']);
    expect(boxes.get('I25')).toEqual(['256.67']);
    expect(boxes.get('I26')).toEqual(['117.33']);
    expect(boxes.get('I30')).toEqual(['180.00']);
    expect(boxes.get('I33')).toEqual(['0.00']);
    expect(boxes.get('I34')).toEqual(['62.67']);
    expect(boxes.get('I38')).toEqual(['0.00']);
  });

  describe('the figures only the taxpayer holds (audit 2026-12-18, R-10)', () => {
    // Box 29 was written as zero whatever the last IT-1 carried, so box 33 overstated what to pay
    // and box 34 understated the balance carried forward; boxes 28, 31 and 32, the Anexo's box 27
    // and the ITBIS paid at customs likewise. Stated when the draft is generated, they liquidate.
    it('declares each as an amount the engine checks', () => {
      expect(itbisIt1.options?.map((option) => [option.name, option.kind])).toEqual([
        ['saldoAFavorAnterior', 'AMOUNT'],
        ['saldosCompensables', 'AMOUNT'],
        ['otrosPagosComputables', 'AMOUNT'],
        ['compensacionesAutorizadas', 'AMOUNT'],
        ['retencionesTarjeta', 'AMOUNT'],
        ['itbisImportaciones', 'AMOUNT'],
        ['itbisPercibido', 'AMOUNT'],
      ]);
    });

    it('carries them into the liquidation, box by box', async () => {
      const { boxes, file } = await build(SALES, PURCHASES, {
        saldosCompensables: '5.00',
        saldoAFavorAnterior: '100.00',
        otrosPagosComputables: '7.00',
        compensacionesAutorizadas: '3.00',
        retencionesTarjeta: '20.00',
      });
      expect(boxes.get('A27')).toEqual(['20.00']);
      // 27 + 29 + 31 of the Anexo: 20 + 180.
      expect(boxes.get('A33')).toEqual(['200.00']);
      expect(boxes.get('I28')).toEqual(['5.00']);
      expect(boxes.get('I29')).toEqual(['100.00']);
      expect(boxes.get('I30')).toEqual(['200.00']);
      expect(boxes.get('I31')).toEqual(['7.00']);
      expect(boxes.get('I32')).toEqual(['3.00']);
      // 26 is 117.33; the credits are 5 + 100 + 200 + 7 + 3 = 315: nothing to pay, 197.67 in favour.
      expect(boxes.get('I33')).toEqual(['0.00']);
      expect(boxes.get('I34')).toEqual(['197.67']);
      expect(boxes.get('I38')).toEqual(['0.00']);
      // The ITBIS paid at customs was not stated: the draft says so, and that it went in at zero.
      expect(file).toContain('No indicaste');
      expect(file).toContain('ITBIS pagado en la DGA');
      expect(file).not.toContain('casilla 29: el «nuevo saldo a favor»');
    });

    it('reduces what is owed by the balance carried from the last return', async () => {
      // Without purchases or withholdings the period owes its ITBIS; the balance in favour pays part.
      const owed = (await build([sale()])).boxes.get('I33')?.[0];
      expect(owed).toBe('180.00');
      const { boxes } = await build([sale()], [], { saldoAFavorAnterior: '50.00' });
      expect(boxes.get('I33')).toEqual(['130.00']);
      expect(boxes.get('I34')).toEqual(['0.00']);
    });

    it('deducts the ITBIS paid at customs, in the column the Anexo keeps for it', async () => {
      const { boxes, file } = await build(SALES, PURCHASES, { itbisImportaciones: '50.00' });
      expect(boxes.get('A50')?.[2]).toBe('50.00');
      expect(boxes.get('A56')?.[2]).toBe('50.00');
      expect(boxes.get('I24')).toEqual(['50.00']);
      expect(boxes.get('I25')).toEqual(['306.67']);
      expect(file).toContain('columna «Importaciones»: muévelo');
    });

    it('credits the ITBIS customs collected from it as an unregistered importer, and says the box may be closed (CT art. 354-1; R-11)', async () => {
      const { boxes, file } = await build([sale()], [], { itbisPercibido: '40.00' });
      expect(boxes.get('A32')).toEqual(['40.00']);
      expect(boxes.get('A33')).toEqual(['40.00']);
      expect(boxes.get('I30')).toEqual(['40.00']);
      // 18 % of 1000, less the 40 collected at customs.
      expect(boxes.get('I33')).toEqual(['140.00']);
      expect(file).toContain('la casilla 33 es 0.00; pregunta a la DGII cómo acreditarlo');
      expect((await build([sale()])).file).not.toContain('354-1, párrafo IV');
    });

    it('says nothing is missing once every figure is stated', async () => {
      const every = Object.fromEntries((itbisIt1.options ?? []).map((option) => [option.name, '0.00']));
      expect((await build(SALES, PURCHASES, every)).file).not.toContain('No indicaste');
    });
  });

  it('declares the withholdings it made as the 606 reports them (IT-1, A to C)', async () => {
    const { boxes, file } = await build(SALES, PURCHASES);
    expect(boxes.get('I43')).toEqual(['500.00']);
    expect(boxes.get('I47')).toEqual(['100.00']);
    expect(boxes.get('I52')).toEqual(['27.00']);
    expect(boxes.get('I56')).toEqual(['18.00']);
    expect(boxes.get('I60')).toEqual(['45.00']);
    expect(boxes.get('I62')).toEqual(['45.00']);
    expect(boxes.get('I67')).toEqual(['45.00']);
    expect(boxes.get('I68')).toEqual(['45.00']);
    expect(file).not.toContain('no coincide con el ITBIS retenido del 606');
  });

  it('warns when the withholdings cannot be classified, and box 60 then falls short of the 606', async () => {
    const unclassified = purchase({ reference: 'CXP-9', fiscalNumber: 'E310000000109', servicesAmount: 1000, goodsAmount: 0, taxWithheld: 180 });
    const { boxes, file } = await build([sale()], [unclassified]);
    expect(boxes.get('I60')).toEqual(['0.00']);
    expect(file).toContain('E310000000109');
    expect(file).toContain('no coincide con el ITBIS retenido del 606 (180.00)');
  });

  it('deducts no ITBIS from a purchase whose own E41 the DGII rejected, says so, and still owes what it withheld (QA-01)', async () => {
    const rejected = PURCHASES.map((document) => (document.fiscalNumber === 'E410000000001' ? { ...document, withoutValidDocument: true } : document));
    const { boxes, file } = await build(SALES, rejected);
    // Goods: 180 − 18 of the credit note, without the 18 of the E41 (180.00 with it).
    expect(boxes.get('A52')).toEqual(['162.00', '60.00', '0.00', '222.00']);
    expect(boxes.get('I22')).toEqual(['162.00']);
    expect(file).toContain('1 compra(s) respaldada(s) por un comprobante propio que la DGII rechazó no suma(n) ITBIS deducible: E410000000001.');
    // The 100 % withheld from the informal supplier is owed all the same.
    expect(boxes.get('I56')).toEqual(['18.00']);
    expect(boxes.get('I67')).toEqual(['45.00']);
    expect((await build(SALES, PURCHASES)).file).not.toContain('comprobante propio que la DGII rechazó');
  });

  it('leaves a withholding paid after the period to that period, as the 606 does', async () => {
    const later = purchase({ paidOn: '2026-09-03', taxWithheld: 54, fiscalAttributes: { purchaseCategory: '02', withholdingServiceCategory: 'PROFESSIONAL' } });
    const { boxes } = await build([sale()], [later]);
    expect(boxes.get('I43')).toEqual(['0.00']);
    expect(boxes.get('I60')).toEqual(['0.00']);
  });

  describe('a bill of an earlier month, back in the 606 for what was withheld when it was paid', () => {
    // July's credit purchase, paid in August with 30 % withheld: the 606 of August sends it again
    // («Remisión de facturas por segunda vez para reportar retenciones»), and the IT-1 deducted its
    // ITBIS a second time.
    const paidLater = purchase({
      reference: 'CXP-20',
      fiscalNumber: 'E310000000120',
      date: '2026-07-20',
      paidOn: '2026-08-05',
      servicesAmount: 1000,
      goodsAmount: 0,
      taxAmount: 180,
      taxWithheld: 54,
      fiscalAttributes: { purchaseCategory: '02', withholdingServiceCategory: 'PROFESSIONAL' },
    });

    it('declares the withholding and does not deduct its ITBIS again', async () => {
      const { boxes, file } = await build([sale()], [purchase(), paidLater]);
      expect(boxes.get('I43')).toEqual(['1000.00']);
      expect(boxes.get('I52')).toEqual(['54.00']);
      // Only August's own purchase: 180, not 360.
      expect(boxes.get('A56')?.[3]).toBe('180.00');
      expect(boxes.get('I25')).toEqual(['180.00']);
      expect(file).toContain('1 factura(s) de meses anteriores están en el 606 de este período solo por la retención que les hiciste al pagarlas: E310000000120.');
      // What the 606 itself will say is still told, both lines of it.
      expect(file).toContain('ITBIS por adelantar del 606 (no puede ser menor que la casilla 56 en compras locales y servicios)|360.00');
    });
  });

  describe('purchases from a taxpayer under the RST (Decreto 265-19, art. 9, párrafo II; R-11)', () => {
    const fromRst = (overrides: Partial<ReturnPurchaseRecord> = {}) =>
      purchase({
        reference: 'CXP-30',
        fiscalNumber: 'B0100000030',
        servicesAmount: 1000,
        goodsAmount: 0,
        taxAmount: 180,
        taxWithheld: 180,
        paidOn: '2026-08-14',
        fiscalAttributes: { purchaseCategory: '02' },
        withholdingRegimeCodes: ['DO-ITBIS-100-RST'],
        ...overrides,
      });

    it('declares the whole ITBIS withheld in boxes 44 and 45, by the rate billed, whoever the supplier is', async () => {
      const { boxes, file } = await build(
        [sale()],
        [
          fromRst(),
          // A person under the RST: box 39 is not theirs.
          fromRst({ reference: 'CXP-31', fiscalNumber: 'B0100000031', supplierTaxId: '00114272360', servicesAmount: 500, taxAmount: 90, taxWithheld: 90 }),
          fromRst({ reference: 'CXP-32', fiscalNumber: 'B0100000032', servicesAmount: 0, goodsAmount: 200, taxAmount: 32, taxWithheld: 32 }),
        ],
      );
      expect(boxes.get('I39')).toEqual(['0.00']);
      expect(boxes.get('I44')).toEqual(['1500.00']);
      expect(boxes.get('I45')).toEqual(['200.00']);
      expect(boxes.get('I46')).toEqual(['1700.00']);
      expect(boxes.get('I53')).toEqual(['270.00']);
      expect(boxes.get('I54')).toEqual(['32.00']);
      expect(boxes.get('I55')).toEqual(['302.00']);
      expect(boxes.get('I60')).toEqual(['302.00']);
      // Withheld and paid in the period: deductible in it.
      expect(boxes.get('A56')?.[3]).toBe('302.00');
      expect(file).not.toContain('no coincide con el ITBIS retenido del 606');
    });

    it('deducts it in the month it is paid, and not in the month it was billed', async () => {
      const unpaid = await build([sale()], [fromRst({ paidOn: '2026-09-04' })]);
      expect(unpaid.boxes.get('I44')).toEqual(['0.00']);
      expect(unpaid.boxes.get('A56')?.[3]).toBe('0.00');
      expect(unpaid.file).toContain('1 compra(s) a contribuyentes del RST sin pagar en el período: B0100000030. Su ITBIS (180.00) se deduce en el mes en que las pagues');

      const paid = await build([sale()], [fromRst({ date: '2026-07-20', paidOn: '2026-08-14' })]);
      expect(paid.boxes.get('I44')).toEqual(['1000.00']);
      expect(paid.boxes.get('A56')?.[3]).toBe('180.00');
      expect(paid.file).not.toContain('de meses anteriores');
    });

    it('declares, for a comprobante that mixes taxed and exempt, the base that bears what was withheld', async () => {
      // 600 taxed at 18 % and 400 exempt.
      const { boxes, file } = await build([sale()], [fromRst({ taxAmount: 108, taxWithheld: 108 })]);
      expect(boxes.get('I44')).toEqual(['600.00']);
      expect(boxes.get('I60')).toEqual(['108.00']);
      expect(file).toContain('Casilla 44: B0100000030 mezcla(n) operaciones gravadas y exentas.');
    });
  });

  it('does not compute surcharges: Ley 30-26 replaced the instructivo’s, and the OFV computes them', async () => {
    const { boxes, file } = await build(SALES);
    expect(boxes.get('I35')).toBeUndefined();
    expect(file).toContain('Ley 30-26');
    expect(file).toContain('3 % por mes o fracción');
  });

  it('splits section IV by the income type each comprobante declared, adding up to box 11 (F-06)', async () => {
    const { boxes } = await build([
      sale(),
      sale({ fiscalNumber: 'E310000000002', netAmount: 3000, taxAmount: 540, fiscalAttributes: { tipoIngreso: '04' }, lines: [line({ base: 3000, tax: 540 })] }),
      // A credit note on the lease subtracts from the lease's box, not the operations'.
      sale({
        fiscalNumber: 'E340000000001',
        documentType: 'E34',
        modifiedFiscalNumber: 'E310000000002',
        netAmount: 500,
        taxAmount: 90,
        fiscalAttributes: { tipoIngreso: '04' },
        lines: [line({ base: 500, tax: 90 })],
      }),
    ]);
    expect(boxes.get('A11')).toEqual(['', '3500.00']);
    expect(boxes.get('A20')).toEqual(['1000.00']);
    expect(boxes.get('A23')).toEqual(['2500.00']);
  });

  it('refuses a comprobante that does not record its income type, rather than assume one (F-06)', async () => {
    const result = await itbisIt1.build(dataset([sale({ fiscalAttributes: {} })]), {});
    expect(result.refusal).toEqual({ messageKey: 'compliance.report_it1_income_type_missing', params: { count: 1, documents: 'E310000000001' } });
  });

  it('refuses a comprobante whose lines are not known, rather than split its total by guess', async () => {
    const result = await itbisIt1.build(dataset([sale({ lines: undefined })]), {});
    expect(result.refusal).toEqual({ messageKey: 'compliance.report_it1_lines_missing', params: { count: 1, documents: 'E310000000001' } });
  });

  it('refuses a taxed line at a rate the form does not have', async () => {
    const result = await itbisIt1.build(dataset([sale({ lines: [line({ rate: 0.12 })] })]), {});
    expect(result.refusal?.messageKey).toBe('compliance.report_it1_rate_unknown');
  });

  it('refuses a document of a type that is not a sale', async () => {
    const result = await itbisIt1.build(dataset([sale({ fiscalNumber: 'E410000000001', documentType: 'E41' })]), {});
    expect(result.refusal?.messageKey).toBe('compliance.report_it1_document_type_unknown');
  });

  it('warns when the ITBIS the documents charged differs from rate × base, and says it is the excise', async () => {
    const withExcise = sale({ exciseAmount: 100, taxAmount: 198, lines: [line({ tax: 198 })] });
    const { file } = await build([withExcise]);
    expect(file).toContain('suma 198.00 y la casilla 21 (tasa × base) da 180.00; la diferencia es 18.00');
    expect(file).toContain('18.00 es el ITBIS sobre el Impuesto Selectivo al Consumo');
    expect(file).not.toContain('redondeo');
  });

  // QA-14: the RD$8,505 of the QA run were the ITBIS an E44 charged and the dollars of an E46, and
  // the draft blamed rounding or the excise. Each cause is measured, and named with its documents.
  it('attributes a difference to the ITBIS charged on comprobantes it declares exempt, naming them (QA-14)', async () => {
    const special = sale({
      fiscalNumber: 'E440000000001',
      documentType: 'E44',
      netAmount: 45000,
      taxAmount: 8100,
      total: 53100,
      lines: [line({ base: 45000, tax: 8100 })],
    });
    // A document whose stored ITBIS is 1.50 over its lines: rounding, and said to be.
    const rounded = sale({ fiscalNumber: 'E310000000002', taxAmount: 181.5 });
    const { file, boxes } = await build([sale(), special, rounded]);
    expect(boxes.get('I5')).toEqual(['45000.00']);
    expect(boxes.get('I21')).toEqual(['360.00']);
    expect(file).toContain('suma 8461.50 y la casilla 21 (tasa × base) da 360.00; la diferencia es 8101.50');
    expect(file).toContain(
      '8100.00 es ITBIS cobrado en comprobantes que el IT-1 declara exentos o de tasa cero (exportaciones, regímenes especiales o líneas exentas: E440000000001: 8100.00)',
    );
    expect(file).toContain('1.50 es redondeo por línea');
    expect(file).not.toContain('Selectivo al Consumo;');
  });

  it('separates what the DGII accepted from what it has not, and names every e-CF not yet accepted (QA-14)', async () => {
    const pending = sale({ fiscalNumber: 'E440000000001', documentType: 'E44', netAmount: 45000, taxAmount: 0, total: 45000, lines: [line({ base: 45000, tax: 0 })], authority: 'NOT_RECEIVED' });
    const sent = sale({ fiscalNumber: 'E310000000003', authority: 'AWAITING_VERDICT' });
    const paper = sale({ fiscalNumber: 'B0100000001', documentType: 'B01', authority: 'NOT_ELECTRONIC' });
    const note = sale({
      fiscalNumber: 'E340000000001',
      documentType: 'E34',
      modifiedFiscalNumber: 'E310000000001',
      netAmount: 100,
      taxAmount: 18,
      total: 118,
      settlement: NO_SETTLEMENT,
      lines: [line({ base: 100, tax: 18 })],
    });
    const { file } = await build([sale(), note, pending, sent, paper]);
    const rows = file.split('\r\n');
    expect(rows).toContain('—|Aceptados por la DGII|2|900.00|162.00');
    expect(rows).toContain('—|Enviados, sin respuesta de la DGII todavía|1|1000.00|180.00');
    expect(rows).toContain('—|No recibidos por la DGII: por transmitir, en contingencia o con error|1|45000.00|0.00');
    expect(rows).toContain('—|Comprobantes en papel (serie B)|1|1000.00|180.00');
    expect(file).toContain(
      '- 2 e-CF del período todavía no están aceptados por la DGII (46000.00 sin impuestos, 180.00 de ITBIS): E440000000001 (no recibido), E310000000003 (sin respuesta).',
    );
    expect(file).toContain('el ITBIS nace al emitir el comprobante (Código Tributario, art. 338)');
  });

  it('says nothing is pending when the DGII accepted every e-CF', async () => {
    const { file } = await build([sale()]);
    expect(file).not.toContain('todavía no están aceptados');
  });

  // QA-03: a credit note issued against the rejected E31 #4 was subtracted in box 4, though the
  // rejected invoice was in no box: the draft lowered the taxed base and the ITBIS by what it never declared.
  it('does not subtract a note on a comprobante the DGII rejected, and says why (QA-03)', async () => {
    const onRejected = sale({
      fiscalNumber: 'E340000000002',
      documentType: 'E34',
      modifiedFiscalNumber: 'E310000000004',
      netAmount: 2500,
      taxAmount: 450,
      total: 2950,
      settlement: NO_SETTLEMENT,
      lines: [line({ base: 2500, tax: 450 })],
      modifiesRejectedDocument: true,
    });
    const { file, boxes } = await build([sale(), onRejected]);
    expect(boxes.get('A4')).toEqual(['0', '0.00']);
    expect(boxes.get('A11')).toEqual(['', '1000.00']);
    expect(boxes.get('I11')).toEqual(['1000.00']);
    expect(boxes.get('I16')).toEqual(['180.00']);
    expect(file).toContain('- 1 nota(s) modifica(n) un comprobante que la DGII rechazó y no se restan: E340000000002 (modifica E310000000004).');
  });

  it('names the boxes as the 2020 form does: e-CF types in the Anexo A, RST instead of PST', async () => {
    const { file } = await build(SALES, PURCHASES);
    expect(file).toContain('1|Comprobantes válidos para crédito fiscal (01 y 31)|');
    expect(file).toContain('4|Notas de crédito (04 y 34)|');
    expect(file).toContain('44|Bienes o servicios de contribuyentes acogidos al RST al 18 %|');
    expect(file).toContain('55|Total ITBIS retenido a contribuyentes del RST (53+54)|');
    expect(file).not.toMatch(/\bPST\b/);
  });

  it('tells, in April, that the OFV leaves boxes 56 and 57 to be typed at 75 % or 100 %', async () => {
    const april = { year: 2026, month: 4, from: '2026-04-01', to: '2026-04-30' };
    const informal = purchase({
      reference: 'CXP-3',
      fiscalNumber: 'E410000000001',
      supplierTaxId: '00114272360',
      date: '2026-04-05',
      paidOn: '2026-04-05',
      goodsAmount: 100,
      taxAmount: 18,
      taxWithheld: 18,
    });
    const inApril = await itbisIt1.build({ ...dataset([sale({ issueDate: '2026-04-15' })], [informal]), period: april }, {});
    expect(inApril.file).toContain('Abril: la Oficina Virtual no llena las casillas 56 y 57');
    const { file } = await build(SALES, PURCHASES);
    expect(file).not.toContain('Abril:');
  });

  it('gives no coefficient when every operation is taxed', async () => {
    const { boxes } = await build([sale()], [purchase()]);
    expect(boxes.get('A54')).toEqual(['']);
    expect(boxes.get('A56')).toEqual(['180.00', '0.00', '0.00', '180.00']);
    expect(boxes.get('I26')).toEqual(['0.00']);
    expect(boxes.get('I27')).toEqual(['0.00']);
  });
});
