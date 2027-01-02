import type {
  MarketReturnFiling,
  MarketReturnResult,
  ReturnDataset,
  ReturnEmployeeEventRecord,
  ReturnPayslipRecord,
  ReturnPurchaseRecord,
  ReturnSalesRecord,
} from '../../contracts';
import { DO_FILINGS, FORMAT_607_BOXES, annulled608, annulmentCode, consumerInvoices607, foreign609, novedades, purchases606, sales607, suir } from './index';
import { dgiiAmount, optionalAmount } from './formats';

/**
 * The DGII's periodic returns, built from the period's facts.
 *
 * The first implementation emitted six pipe-delimited fields for the 607 and five for the 606, with
 * no header line, against published formats of twenty-three boxes each: what it produced could not
 * be uploaded at all. It also reported annulled comprobantes as sales and derived the tax on a
 * purchase by dividing an inclusive total by 1.18.
 *
 * The expected records below are written from the published layouts (Norma General 07-2018), box by
 * box, independently of the generator — a test written from the code agrees with the code.
 */
describe('DGII periodic returns', () => {
  const periodOf = ({ year, month }: { year: number; month: number }) => {
    const mm = String(month).padStart(2, '0');
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { year, month, from: `${year}-${mm}-01`, to: `${year}-${mm}-${last}` };
  };

  const dataset = (
    parts: {
      sales?: readonly ReturnSalesRecord[];
      purchases?: readonly ReturnPurchaseRecord[];
      foreign?: readonly ReturnPurchaseRecord[];
      payslips?: readonly ReturnPayslipRecord[];
      events?: readonly ReturnEmployeeEventRecord[];
      fiscalProfile?: Record<string, string>;
      period?: { year: number; month: number };
      filerTaxId?: string;
    } = {},
  ): ReturnDataset => ({
    filer: {
      taxId: parts.filerTaxId ?? '131-19031-6',
      legalName: 'Mi Empresa SRL',
      country: 'DO',
      taxpayerKind: 'company',
      fiscalProfile: parts.fiscalProfile ?? { tipoIngreso: '01' },
    },
    period: periodOf(parts.period ?? { year: 2026, month: 8 }),
    sales: async () => parts.sales ?? [],
    purchases: async () => parts.purchases ?? [],
    foreignPurchases: async () => parts.foreign ?? [],
    accounts: async () => [],
    journals: async () => [],
    payslips: async () => parts.payslips ?? [],
    employeeEvents: async () => parts.events ?? [],
    withholdingsSuffered: async () => [],
  });

  const sale = (overrides: Partial<ReturnSalesRecord> = {}): ReturnSalesRecord => ({
    // What the comprobante declared when it was issued (F-06): an ordinary operations sale.
    fiscalAttributes: { tipoIngreso: '01' },
    fiscalNumber: 'E310000000001',
    documentType: 'E31',
    issueDate: '2026-08-15',
    counterpartyTaxId: '101234563',
    counterpartyDocumentType: 'RNC',
    counterpartyDocumentCountry: 'DO',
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
    settlement: { cash: 1180, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
    annulled: false,
    annulmentCode: null,
    annulmentReason: null,
    origin: 'DOCUMENT',
    authority: 'ACCEPTED',
    ...overrides,
  });

  const purchase = (overrides: Partial<ReturnPurchaseRecord> = {}): ReturnPurchaseRecord => ({
    kind: 'bill',
    reference: 'B0100000001',
    supplierName: 'Suplidor SRL',
    supplierTaxId: '130862346',
    supplierTaxIdType: 'RNC',
    supplierTaxIdCountry: 'DO',
    supplierCountry: 'DO',
    fiscalNumber: 'B0100000001',
    withoutValidDocument: false,
    supplierDocumentNumber: null,
    modifiedFiscalNumber: null,
    date: '2026-08-10',
    paidOn: null,
    fiscalAttributes: { purchaseCategory: '06' },
    withholdingRegimeCodes: [],
    paymentFiscalCode: '01',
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

  const creditNote = (overrides: Partial<ReturnPurchaseRecord> = {}): ReturnPurchaseRecord =>
    purchase({
      kind: 'credit_note',
      reference: 'ND-2026-000001',
      fiscalNumber: 'B0400000007',
      modifiedFiscalNumber: 'B0100000001',
      date: '2026-08-12',
      // The 606 codes a credit note's «forma de pago» itself; the note carries none.
      paymentFiscalCode: null,
      servicesAmount: 50,
      goodsAmount: 150,
      taxAmount: 36,
      total: 236,
      ...overrides,
    });

  /** The file, or a failure naming the refusal that came back instead. */
  const fileOf = async (filing: MarketReturnFiling, data: ReturnDataset, options = {}): Promise<string> => {
    const result: MarketReturnResult = await filing.build(data, options);
    if (!result.file) throw new Error(`refused: ${result.refusal?.messageKey}`);
    return result.file;
  };

  describe('607 — ventas', () => {
    it('has the twenty-three boxes of the published format, in order', () => {
      expect(FORMAT_607_BOXES).toHaveLength(23);
      expect(FORMAT_607_BOXES[6]).toBe('Fecha de Retención');
      expect(FORMAT_607_BOXES[7]).toBe('Monto Facturado');
      expect(FORMAT_607_BOXES.slice(16)).toEqual([
        'Efectivo',
        'Cheque/Transferencia/Depósito',
        'Tarjeta Débito/Crédito',
        'Venta a Crédito',
        'Bonos o Certificados de Regalo',
        'Permuta',
        'Otras Formas de Ventas',
      ]);
    });

    it('writes the header and a cash sale exactly as the format lays them out', async () => {
      const body = await fileOf(sales607, dataset({ sales: [sale()] }));
      const [header, row] = body.split('\r\n');

      // 607 | RNC | período | cantidad de registros
      expect(header).toBe('607|131190316|202608|1');
      //           1         2 3             4 5  6        7 8    9  10-16    17   18-23
      // 5 — tipo de ingreso: one digit, as the DGII's tool writes it (`Mid(campo, 2, 1)` of `01`).
      // Amounts as the tool writes each cell (`Trim(.Cells(...))`, VBA's `CStr`; R-10): no trailing
      // zeros, and the columns its validation lets stay empty are blank without an amount. The bytes
      // the official tool produces from the same sale.
      expect(row).toBe('101234563|1|E310000000001||1|20260815||1000|180||||||||1180||||||');
    });

    it('reports what the customer withheld, and when, from the receipts that carried it', async () => {
      const body = await fileOf(
        sales607,
        dataset({
          sales: [
            sale({
              taxWithheld: 54,
              incomeTaxWithheld: 100,
              withheldOn: '2026-09-10',
              settlement: { cash: 0, transfer: 0, card: 0, credit: 1180, giftCard: 0, swap: 0, other: 0 },
            }),
          ],
        }),
      );
      const boxes = body.split('\r\n')[1].split('|');
      expect(boxes[6]).toBe('20260910'); // 7 — Fecha de Retención
      expect(boxes[9]).toBe('54'); // 10 — ITBIS retenido por terceros
      expect(boxes[11]).toBe('100'); // 12 — Retención renta por terceros
      expect(boxes[19]).toBe('1180'); // 20 — Venta a crédito
    });

    it('leaves the withholding date empty when nothing was withheld', async () => {
      // Expected at issuance is not withheld: until a receipt carries it, boxes 7, 10 and 12 are empty.
      const body = await fileOf(sales607, dataset({ sales: [sale()] }));
      const boxes = body.split('\r\n')[1].split('|');
      expect(boxes[6]).toBe('');
      expect(boxes[9]).toBe('');
    });

    it('files a cédula as type 2, by the document the sale recorded', async () => {
      const body = await fileOf(
        sales607,
        dataset({ sales: [sale({ counterpartyTaxId: '00112345678', counterpartyDocumentType: 'CEDULA', counterpartyDocumentCountry: 'DO' })] }),
      );
      expect(body.split('\r\n')[1].split('|')[1]).toBe('2');
    });

    describe('a buyer without a Dominican document (QA-04)', () => {
      const exportTo = (overrides: Partial<ReturnSalesRecord>) =>
        sale({ fiscalNumber: 'E460000000001', documentType: 'E46', taxAmount: 0, total: 1000, ...overrides });
      const firstBoxes = async (record: ReturnSalesRecord) =>
        (await fileOf(sales607, dataset({ sales: [record] }))).split('\r\n')[1].split('|');

      it('files a passport as type 3, letters and all, as the DGII’s tool takes it', async () => {
        const boxes = await firstBoxes(
          exportTo({ counterpartyTaxId: 'X1234567', counterpartyDocumentType: 'PASSPORT', counterpartyDocumentCountry: 'XX' }),
        );
        // It used to be stripped to `1234567`: another person's number, of no type.
        expect(boxes.slice(0, 2)).toEqual(['X1234567', '3']);
      });

      it('files a foreign tax number as type 3 even when it is only digits', async () => {
        const boxes = await firstBoxes(
          exportTo({ counterpartyTaxId: '123456789', counterpartyDocumentType: 'FOREIGN_TAX_ID', counterpartyDocumentCountry: 'XX' }),
        );
        // Nine digits read as an RNC by shape; the document says it is not one.
        expect(boxes.slice(0, 2)).toEqual(['123456789', '3']);
      });

      it('files a passport as it was keyed, in the DGII tool\'s letters and digits', async () => {
        const boxes = await firstBoxes(exportTo({ counterpartyTaxId: 'x-123 4567', counterpartyDocumentType: 'PASSPORT', counterpartyDocumentCountry: 'XX' }));
        expect(boxes.slice(0, 2)).toEqual(['X1234567', '3']);
      });

      it('refuses a number without its document rather than read it by its shape (L-8b)', async () => {
        await expect(
          fileOf(sales607, dataset({ sales: [sale({ counterpartyTaxId: '101234563', counterpartyDocumentType: null, counterpartyDocumentCountry: null })] })),
        ).rejects.toThrow('607: E310000000001 names a buyer by a number without its document');
      });

      it('refuses a Dominican document the 607 has no identification type for', async () => {
        await expect(
          fileOf(sales607, dataset({ sales: [sale({ counterpartyTaxId: '12345', counterpartyDocumentType: 'NOT_A_DOCUMENT', counterpartyDocumentCountry: 'DO' })] })),
        ).rejects.toThrow('607: the Dominican document NOT_A_DOCUMENT has no identification type');
      });

      it('an RNC or a cédula the document named is filed as that kind', async () => {
        const rnc = await firstBoxes(sale({ counterpartyTaxId: '101-23456-3', counterpartyDocumentType: 'RNC', counterpartyDocumentCountry: 'DO' }));
        expect(rnc.slice(0, 2)).toEqual(['101234563', '1']);
        const cedula = await firstBoxes(sale({ counterpartyTaxId: '001-1234567-8', counterpartyDocumentType: 'CEDULA', counterpartyDocumentCountry: 'DO' }));
        expect(cedula.slice(0, 2)).toEqual(['00112345678', '2']);
      });
    });

    it('reports the legal service charge in box 16', async () => {
      const body = await fileOf(sales607, dataset({ sales: [sale({ serviceCharge: 100 })] }));
      expect(body.split('\r\n')[1].split('|')[15]).toBe('100');
    });

    it('leaves out a note on a comprobante the DGII rejected: that comprobante is in no 607 (QA-03)', async () => {
      const onRejected = sale({
        fiscalNumber: 'E340000000002',
        documentType: 'E34',
        modifiedFiscalNumber: 'E310000000004',
        netAmount: 2500,
        taxAmount: 450,
        total: 2950,
        modifiesRejectedDocument: true,
      });
      const body = await fileOf(sales607, dataset({ sales: [sale(), onRejected] }));
      expect(body.split('\r\n')).toHaveLength(2);
      expect(body).not.toContain('E340000000002');
    });

    it('leaves a factura de consumo under RD$250,000 out of the TXT: it goes to the summary (NG 10-18)', async () => {
      const ticket = sale({
        fiscalNumber: 'B0200000001',
        documentType: 'B02',
        issueDate: '2026-08-02',
        counterpartyTaxId: null,
        counterpartyName: null,
        netAmount: 100,
        taxAmount: 18,
        total: 118,
        settlement: { cash: 118, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
        origin: 'TILL',
      });
      const body = await fileOf(sales607, dataset({ sales: [sale(), ticket] }));
      expect(body.split('\r\n')).toHaveLength(2);
      expect(body).not.toContain('B0200000001');
    });

    it('writes a factura de consumo of RD$250,000 or more as a line, with the buyer identified', async () => {
      const large = sale({
        fiscalNumber: 'E320000000009',
        documentType: 'E32',
        counterpartyTaxId: '00112345678',
        counterpartyDocumentType: 'CEDULA',
        counterpartyDocumentCountry: 'DO',
        netAmount: 250000,
        taxAmount: 45000,
        total: 295000,
        settlement: { cash: 0, transfer: 295000, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
      });
      const row = (await fileOf(sales607, dataset({ sales: [large] }))).split('\r\n')[1].split('|');
      expect(row.slice(0, 3)).toEqual(['00112345678', '2', 'E320000000009']);
      expect(row[7]).toBe('250000');

      const anonymous = await sales607.build(dataset({ sales: [{ ...large, counterpartyTaxId: null }] }), {});
      expect(anonymous.refusal).toMatchObject({
        messageKey: 'compliance.report_607_record_incomplete',
        params: { count: 1, documents: 'E320000000009 (1)' },
      });
    });

    it('lets a note on a small factura de consumo through without the buyer, as the tool does', async () => {
      const note = sale({
        fiscalNumber: 'E340000000001',
        documentType: 'E34',
        modifiedFiscalNumber: 'E320000000001',
        counterpartyTaxId: null,
        netAmount: 50,
        taxAmount: 9,
        total: 59,
        settlement: { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
      });
      const row = (await fileOf(sales607, dataset({ sales: [note] }))).split('\r\n')[1].split('|');
      expect(row.slice(0, 4)).toEqual(['', '', 'E340000000001', 'E320000000001']);
    });

    it('refuses the lines the DGII tool rejects, naming each with the fields to correct', async () => {
      const result = await sales607.build(
        dataset({
          sales: [
            sale({ fiscalNumber: 'E310000000002', counterpartyTaxId: null }),
            sale({ fiscalNumber: 'E340000000002', documentType: 'E34', modifiedFiscalNumber: null }),
            sale({ fiscalNumber: 'E310000000003', netAmount: 10, taxAmount: 18 }),
            sale({ fiscalNumber: 'E310000000004', settlement: { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 } }),
          ],
        }),
        {},
      );
      expect(result.refusal).toMatchObject({
        messageKey: 'compliance.report_607_record_incomplete',
        params: { count: 4, documents: 'E310000000002 (1); E340000000002 (4); E310000000003 (8); E310000000004 (17)' },
      });
    });

    it('writes the income type each comprobante declared, whatever the company declares now (F-06)', async () => {
      const lease = sale({ fiscalNumber: 'E310000000002', fiscalAttributes: { tipoIngreso: '04' } });
      // The company's profile today says «financial»: it is not what either document declared.
      const body = await fileOf(sales607, dataset({ sales: [sale(), lease], fiscalProfile: { tipoIngreso: '02' } }));
      const [, first, second] = body.split('\r\n');
      expect(first.split('|')[4]).toBe('1');
      expect(second.split('|')[4]).toBe('4');
    });

    it('refuses a comprobante that does not record the income type it declared: none is assumed (F-06)', async () => {
      for (const fiscalAttributes of [{}, { tipoIngreso: '99' }] as Array<Record<string, string>>) {
        const result = await sales607.build(dataset({ sales: [sale({ fiscalAttributes })], fiscalProfile: { tipoIngreso: '01' } }), {});
        expect(result.refusal).toMatchObject({
          messageKey: 'compliance.report_607_record_incomplete',
          params: { count: 1, documents: 'E310000000001 (5)' },
        });
      }
    });

    it('leaves an annulled comprobante to the 608', async () => {
      const body = await fileOf(
        sales607,
        dataset({ sales: [sale(), sale({ fiscalNumber: 'E310000000002', annulled: true })] }),
      );
      expect(body.split('\r\n')).toHaveLength(2);
      expect(body).toContain('607|131190316|202608|1');
      expect(body).not.toContain('E310000000002');
    });

    it('counts no records when the period is empty', async () => {
      expect(await fileOf(sales607, dataset())).toBe('607|131190316|202608|0');
    });

    it('ends lines in CRLF with no break after the last, as the DGII tool writes the file', async () => {
      const body = await fileOf(sales607, dataset({ sales: [sale(), sale({ fiscalNumber: 'E310000000002' })] }));
      expect(body.match(/\r\n/g)).toHaveLength(2);
      expect(body.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
      expect(body.endsWith('\r\n')).toBe(false);
    });
  });

  describe('607 y 608 — dispensa a quien emite el 100 % en e-CF (F-08)', () => {
    const facts = (emissionMode: 'BOTH' | 'ELECTRONIC' | 'TRADITIONAL' | null, sales?: ReturnSalesRecord[], fiscalProfile: Record<string, string> = {}) => ({
      emissionMode,
      sales,
      filer: { taxId: '131190316', legalName: 'QA', country: 'DO', taxpayerKind: 'company' as const, fiscalProfile },
    });

    it('dispenses both when every comprobante of the period is an e-NCF, citing the rule', () => {
      const period = [sale(), sale({ fiscalNumber: 'E320000000002' })];
      for (const filing of [sales607, annulled608]) {
        expect(filing.dispensation?.(facts('BOTH', period))).toEqual({
          messageKey: 'returns.do.dispensed_electronic_issuer',
          params: { code: filing.code, basis: expect.stringContaining('Norma General 01-20') },
          basis: expect.stringContaining('Norma General 01-20'),
        });
      }
    });

    it('owes both for a month with a serie B comprobante, whatever the company is set up as', () => {
      const period = [sale(), sale({ fiscalNumber: 'B0100000001' })];
      expect(sales607.dispensation?.(facts('ELECTRONIC', period))).toBeNull();
      expect(annulled608.dispensation?.(facts('ELECTRONIC', period))).toBeNull();
    });

    it('a month with nothing issued is dispensed only for a company that issues electronically only', () => {
      // Nothing was sent, so nothing is said to have been received: the words speak of the set-up.
      expect(sales607.dispensation?.(facts('ELECTRONIC', []))).toMatchObject({ messageKey: 'returns.do.dispensed_electronic_only' });
      expect(sales607.dispensation?.(facts('BOTH', []))).toBeNull();
      expect(sales607.dispensation?.(facts(null, []))).toBeNull();
    });

    it('without a period built, answers from the emission mode alone', () => {
      // The calendar has read no comprobante: it may not claim the DGII «ya los recibió» (QA-13).
      expect(sales607.dispensation?.(facts('ELECTRONIC'))).toMatchObject({
        messageKey: 'returns.do.dispensed_electronic_only',
        params: { code: '607' },
      });
      expect(sales607.dispensation?.(facts('BOTH'))).toBeNull();
      expect(sales607.dispensation?.(facts('TRADITIONAL'))).toBeNull();
    });

    it('names the e-CF the DGII has not accepted, rather than saying it received them all (QA-13)', () => {
      // The month's E31 0003 was never transmitted and the 0004 waits for a verdict: «la DGII ya los
      // recibió» was false for both, and the company was told it had nothing left to do.
      const period = [
        sale(),
        sale({ fiscalNumber: 'E310000000003', authority: 'NOT_RECEIVED' }),
        sale({ fiscalNumber: 'E310000000004', authority: 'AWAITING_VERDICT' }),
      ];
      for (const filing of [sales607, annulled608]) {
        expect(filing.dispensation?.(facts('ELECTRONIC', period))).toEqual({
          messageKey: 'returns.do.dispensed_electronic_issuer_pending',
          params: {
            code: filing.code,
            basis: expect.stringContaining('Norma General 01-20'),
            count: 2,
            documents: 'E310000000003, E310000000004',
          },
          basis: expect.stringContaining('Norma General 01-20'),
        });
      }
    });

    it('does not count an annulled e-CF as one the DGII still owes a verdict on', () => {
      const period = [sale(), sale({ fiscalNumber: 'E310000000005', authority: 'NOT_RECEIVED', annulled: true })];
      expect(sales607.dispensation?.(facts('ELECTRONIC', period))).toMatchObject({ messageKey: 'returns.do.dispensed_electronic_issuer' });
    });

    it('never dispenses the 606 for issuing electronically: what the company buys is still owed', () => {
      expect(purchases606.dispensation?.(facts('ELECTRONIC', [sale()]))).toBeNull();
    });

    it('does not ask a taxpayer under the RST for the returns its own annual one replaces (R-11)', () => {
      // Decreto 265-19, art. 10 (formatos y anticipos) y DGII, Consulta 21-2024 (606, 607 e IT-1).
      const codesDispensed = (profile: Record<string, string>) =>
        DO_FILINGS.filter((filing) => filing.dispensation?.(facts('BOTH', [sale({ fiscalNumber: 'B0100000001' })], profile))).map((filing) => filing.code);

      for (const regimenTributario of ['RST_INGRESOS', 'RST_COMPRAS', 'RST_AGROPECUARIO']) {
        // The IR-17 and the IR-3 stay: it withholds income tax like anyone else (art. 9, párrafo III).
        expect(codesDispensed({ regimenTributario })).toEqual(['606', '607', '607-FC', '608', '609', 'IT-1', 'ANTICIPO-ISR', 'IR-2', 'IR-1']);
      }
      expect(codesDispensed({ regimenTributario: 'ORDINARIO' })).toEqual([]);
      expect(codesDispensed({})).toEqual([]);
      expect(purchases606.dispensation?.(facts('BOTH', undefined, { regimenTributario: 'RST_COMPRAS' }))).toMatchObject({
        messageKey: 'returns.do.dispensed_simplified_regime',
        params: { code: '606', basis: expect.stringContaining('Decreto 265-19') },
      });
    });
  });

  describe('607-FC — resumen de facturas de consumo', () => {
    it('totals every factura de consumo of the period, including those also in the TXT, and none annulled', async () => {
      const consumer = (overrides: Partial<ReturnSalesRecord>) =>
        sale({ documentType: 'B02', counterpartyTaxId: null, ...overrides });
      const body = await fileOf(
        consumerInvoices607,
        dataset({
          sales: [
            sale(), // a crédito fiscal: not a factura de consumo
            consumer({ fiscalNumber: 'B0200000001', netAmount: 100, taxAmount: 18, serviceCharge: 10 }),
            consumer({ fiscalNumber: 'E320000000001', documentType: 'E32', netAmount: 300000, taxAmount: 54000, counterpartyTaxId: '00112345678', counterpartyDocumentType: 'CEDULA', counterpartyDocumentCountry: 'DO' }),
            consumer({ fiscalNumber: 'B0200000002', netAmount: 999, taxAmount: 0, annulled: true }),
          ],
        }),
      );
      expect(body.split('\r\n').slice(1)).toEqual([
        'Cantidad NCFs Emitidos de F.C.|2',
        'Total Monto Facturado|300100.00',
        'Total ITBIS Facturado|54018.00',
        'Impuesto Selectivo al Consumo|0.00',
        'Total Otros Impuestos/Tasas|0.00',
        'Total Monto Propina Legal|10.00',
        'De ellas, menores de RD$250,000.00|1',
      ]);
    });
  });

  describe('606 — compras', () => {
    it('emits a header and the full column set', async () => {
      const body = await fileOf(purchases606, dataset({ purchases: [purchase()] }));
      const [header, row] = body.split('\r\n');
      expect(header).toBe('606|131190316|202608|1');
      expect(row.split('|')).toHaveLength(23);
    });

    it('reports the tax actually borne, not one reverse-engineered from the total', async () => {
      // An exempt purchase: the old report derived 18 % from the inclusive total regardless.
      const body = await fileOf(
        purchases606,
        dataset({ purchases: [purchase({ goodsAmount: 1000, taxAmount: 0, total: 1000 })] }),
      );
      // ITBIS facturado always carries an amount, zero included: the tool's cell is never blank.
      expect(body.split('\r\n')[1].split('|')[10]).toBe('0');
    });

    it('carries the withholding and the deductible remainder, as the DGII tool computes it', async () => {
      const body = await fileOf(
        purchases606,
        dataset({
          purchases: [
            purchase({
              paidOn: '2026-08-20',
              taxWithheld: 54,
              taxProportional: 30,
              taxToCost: 20,
              incomeTaxWithheld: 100,
              fiscalAttributes: { purchaseCategory: '02', isrRetentionType: '02' },
            }),
          ],
        }),
      );
      const columns = body.split('\r\n')[1].split('|');
      expect(columns[6]).toBe('20260820'); // fecha de pago
      expect(columns[11]).toBe('54'); // ITBIS retenido
      expect(columns[12]).toBe('30'); // ITBIS sujeto a proporcionalidad
      expect(columns[13]).toBe('20'); // ITBIS llevado al costo
      // ITBIS por adelantar = facturado − llevado al costo (instructivo 606, campo 15; the tool's
      // `ItbisAdelantar = ItbisFacturado - ItbisAgregado`). Proportionality is not subtracted here.
      expect(columns[14]).toBe('160');
      expect(columns[16]).toBe('02'); // tipo de retención en ISR
      expect(columns[17]).toBe('100');
      expect(columns[22]).toBe('01'); // forma de pago: the method that settled it
    });

    it('reports a bill still owed at the end of the month as a purchase on credit, without a payment date', async () => {
      const body = await fileOf(purchases606, dataset({ purchases: [purchase({ paidOn: null })] }));
      const columns = body.split('\r\n')[1].split('|');
      expect(columns[6]).toBe('');
      expect(columns[22]).toBe('04');
    });

    it('leaves a payment made after the period, and its withholding, to the month it was made', async () => {
      const paidLater = purchase({
        paidOn: '2026-09-05',
        taxWithheld: 54,
        incomeTaxWithheld: 100,
        fiscalAttributes: { purchaseCategory: '02', isrRetentionType: '02' },
      });
      const august = (await fileOf(purchases606, dataset({ purchases: [paidLater] }))).split('\r\n')[1].split('|');
      expect(august[6]).toBe('');
      expect(august[11]).toBe('');
      expect(august[16]).toBe('');
      expect(august[17]).toBe('');
      expect(august[22]).toBe('04');

      // September's 606 sends it again, on its NCF and original date, with the withholding.
      const september = (
        await fileOf(purchases606, dataset({ period: { year: 2026, month: 9 }, purchases: [paidLater] }))
      ).split('\r\n')[1].split('|');
      expect(september[3]).toBe('B0100000001');
      expect(september[5]).toBe('20260810');
      expect(september[6]).toBe('20260905');
      expect(september[11]).toBe('54');
      expect(september[16]).toBe('02');
      expect(september[17]).toBe('100');
    });

    it('names the filer on the comprobantes it issues itself for minor expenses and payments abroad', async () => {
      const body = await fileOf(
        purchases606,
        dataset({
          // A valid RNC: the line is checked like any other, and the DGII rejects a wrong one.
          filerTaxId: '131190316',
          purchases: [
            purchase({ fiscalNumber: 'B1300000001', supplierTaxId: null, supplierName: 'Caja chica' }),
            purchase({ fiscalNumber: 'E470000000001', supplierTaxId: null, supplierName: 'Cloud Inc.', supplierCountry: 'US' }),
          ],
        }),
      );
      const [, minor, abroad] = body.split('\r\n');
      expect(minor.split('|').slice(0, 2)).toEqual(['131190316', '1']);
      expect(abroad.split('|').slice(0, 2)).toEqual(['131190316', '1']);
    });

    it('refuses the lines the DGII tool rejects, naming each with the fields to correct', async () => {
      const result = await purchases606.build(
        dataset({
          purchases: [
            // A comprobante de compras is issued to a person: a cédula, not an RNC.
            purchase({ fiscalNumber: 'B1100000001', supplierTaxId: '130862346' }),
            // An ISR withholding without its type.
            purchase({ fiscalNumber: 'B0100000003', paidOn: '2026-08-20', incomeTaxWithheld: 100 }),
            // Nothing billed.
            purchase({ fiscalNumber: 'B0100000004', goodsAmount: 0, servicesAmount: 0, taxAmount: 0 }),
            // Paid by a method that has no DGII code.
            purchase({ fiscalNumber: 'B0100000005', paidOn: '2026-08-20', paymentFiscalCode: null }),
          ],
        }),
        {},
      );
      expect(result.refusal).toMatchObject({
        messageKey: 'compliance.report_606_record_incomplete',
        params: {
          count: 4,
          bills: 'B1100000001 (1); B0100000003 (17); B0100000004 (10); B0100000005 (23)',
        },
      });
    });

    it('refuses to produce a file the DGII would reject, naming the documents without a supplier id (QA B-02)', async () => {
      const result = await purchases606.build(
        dataset({
          purchases: [
            purchase(),
            purchase({ fiscalNumber: 'B0100000002', supplierTaxId: null, supplierName: 'Sin RNC SRL' }),
            purchase({ fiscalNumber: 'B0100000003', supplierTaxId: '130862347', supplierName: 'Dígito malo SRL' }),
          ],
        }),
        {},
      );
      expect(result.refusal).toMatchObject({
        messageKey: 'compliance.report_606_supplier_tax_id_missing',
        params: { count: 2, bills: 'B0100000002 (Sin RNC SRL), B0100000003 (Dígito malo SRL)' },
      });
      expect(result.file).toBeUndefined();
    });

    it('refuses a purchase nobody classified rather than filing a category it never stated', async () => {
      const result = await purchases606.build(
        dataset({ purchases: [purchase({ fiscalAttributes: {} })] }),
        {},
      );
      expect(result.refusal).toMatchObject({ messageKey: 'compliance.report_606_purchase_not_classified' });
    });

    it('refuses to file while the DGII has rejected a comprobante the company issued itself, naming it (QA-01)', async () => {
      const informal = purchase({ fiscalNumber: 'E410000000001', supplierTaxId: '00113918205', supplierTaxIdType: 'CEDULA', supplierName: 'José Ramírez' });
      const accepted = await purchases606.build(dataset({ purchases: [informal] }), {});
      expect(accepted.refusal).toBeUndefined();
      expect(accepted.file).toContain('E410000000001');

      const rejected = await purchases606.build(dataset({ purchases: [purchase(), { ...informal, withoutValidDocument: true }] }), {});
      expect(rejected.file).toBeFalsy();
      expect(rejected.refusal).toMatchObject({
        messageKey: 'compliance.report_606_own_document_rejected',
        params: { count: 1, bills: 'E410000000001 (José Ramírez)' },
      });
    });

    it('takes a comprobante de compras issued to a foreign person, whose RNC starts with 5, as the DGII tool does (QA-01)', async () => {
      const foreigner = (taxId: string) => purchase({ fiscalNumber: 'E410000000002', supplierTaxId: taxId });
      const body = await fileOf(purchases606, dataset({ purchases: [foreigner('501234568')] }));
      expect(body.split('\r\n')[1].split('|').slice(0, 2)).toEqual(['501234568', '1']);
      // A company's RNC is not one: a company issues its own comprobante.
      const company = await purchases606.build(dataset({ purchases: [foreigner('130862346')] }), {});
      expect(company.refusal?.messageKey).toBe('compliance.report_606_record_incomplete');
    });

    it('names the supplier by the document the bill froze, never by the number\'s length (L-8c)', async () => {
      // A cédula is written as a cédula (type 2), an RNC as an RNC (type 1).
      const person = purchase({ supplierTaxId: '00113918205', supplierTaxIdType: 'CEDULA' });
      expect((await fileOf(purchases606, dataset({ purchases: [person] }))).split('\r\n')[1].split('|').slice(0, 2)).toEqual([
        '00113918205',
        '2',
      ]);
      // Nine digits another state issued are no RNC, and eleven digits frozen as an RNC are no
      // cédula: the supplier is unidentified, and the file is refused naming the bill.
      for (const unidentified of [
        purchase({ reference: 'FAC-CO', supplierTaxIdType: 'NIT', supplierTaxIdCountry: 'CO' }),
        purchase({ reference: 'FAC-RNC', supplierTaxId: '00113918205', supplierTaxIdType: 'RNC' }),
      ]) {
        const refused = await purchases606.build(dataset({ purchases: [unidentified] }), {});
        expect(refused.file).toBeFalsy();
        expect(refused.refusal?.messageKey).toBe('compliance.report_606_supplier_tax_id_missing');
      }
    });

    it('refuses the comprobantes the company issues itself while its own number is not its document (L-8c)', async () => {
      // The company declared itself a company: a cédula is not its RNC, so the B13 cannot name it.
      const minor = purchase({ fiscalNumber: 'B1300000001', supplierTaxId: null, supplierTaxIdType: null, supplierTaxIdCountry: null });
      const result = await purchases606.build(dataset({ purchases: [minor], filerTaxId: '00113918205' }), {});
      expect(result.file).toBeFalsy();
      expect(result.refusal).toEqual({
        messageKey: 'compliance.report_606_filer_tax_id_invalid',
        params: { taxId: '00113918205', count: 1, bills: 'B1300000001' },
      });
    });

    describe('supplier credit notes', () => {
      it('reports the note as its own record, paired with the bill it modifies', async () => {
        const body = await fileOf(purchases606, dataset({ purchases: [purchase(), creditNote()] }));
        const [header, , noteRow] = body.split('\r\n');
        expect(header).toBe('606|131190316|202608|2');

        const columns = noteRow.split('|');
        expect(columns).toHaveLength(23);
        expect(columns[0]).toBe('130862346');
        expect(columns[3]).toBe('B0400000007'); // the note's own NCF
        expect(columns[4]).toBe('B0100000001'); // NCF modificado: the bill's
        expect(columns[5]).toBe('20260812');
        expect(columns[6]).toBe(''); // no payment date: it was not paid, it reduced a debt
        expect(columns[9]).toBe('200');
        expect(columns[10]).toBe('36');
        expect(columns[14]).toBe('36'); // the ITBIS credit it gives back
        expect(columns[22]).toBe('06'); // forma de pago: nota de crédito
      });

      it('refuses a note whose bill carries no NCF, naming it', async () => {
        const result = await purchases606.build(
          dataset({ purchases: [creditNote({ modifiedFiscalNumber: null })] }),
          {},
        );
        expect(result.refusal).toMatchObject({
          messageKey: 'compliance.report_606_credit_note_without_modified_ncf',
          params: { count: 1, notes: 'ND-2026-000001 (B0400000007)' },
        });
      });
    });
  });

  describe('608 — comprobantes anulados', () => {
    it('reports an annulled comprobante with the code recorded when it was voided', async () => {
      const body = await fileOf(
        annulled608,
        dataset({ sales: [sale({ fiscalNumber: 'B0100000001', annulled: true, annulmentCode: '02', annulmentReason: 'Error de impresión' })] }),
      );
      const [header, row] = body.split('\r\n');
      expect(header).toBe('608|131190316|202608|1');
      expect(row).toBe('B0100000001|20260815|02');
    });

    it('leaves an e-NCF out: the 608 tool takes paper NCFs only, and an e-NCF is annulled by ANECF', async () => {
      const body = await fileOf(annulled608, dataset({ sales: [sale({ annulled: true, annulmentCode: '04' })] }));
      expect(body).toBe('608|131190316|202608|0');
    });

    it('derives the code from the words only where they are the DGII catalogue\'s own', async () => {
      const body = await fileOf(
        annulled608,
        dataset({ sales: [sale({ fiscalNumber: 'B0100000001', annulled: true, annulmentReason: 'Devolución de productos' })] }),
      );
      expect(body.split('\r\n')[1]).toBe('B0100000001|20260815|06');
      expect(annulmentCode('Impresión defectuosa')).toBe('03');
      expect(annulmentCode('Errores de impresión')).toBe('02');
      expect(annulmentCode('Pérdida de talonario')).toBe('10');
      // Neither «duplicado» nor «cancelada» is one of the ten, and «06» is not «otros».
      expect(annulmentCode('Duplicado por error')).toBeNull();
      expect(annulmentCode('Cancelada')).toBeNull();
    });

    it('refuses an uncoded annulment unless the filer states its type, and then files that one', async () => {
      const voided = sale({ fiscalNumber: 'B0100000001', annulled: true, annulmentReason: 'Duplicado por error' });
      const refused = await annulled608.build(dataset({ sales: [voided] }), {});
      expect(refused.refusal).toMatchObject({
        messageKey: 'compliance.report_608_annulment_type_missing',
        params: { count: 1, documents: 'B0100000001 (Duplicado por error)' },
      });
      const body = await fileOf(annulled608, dataset({ sales: [voided] }), { tipoAnulacion: '04' });
      expect(body.split('\r\n')[1]).toBe('B0100000001|20260815|04');
    });

    it('reports nothing for a comprobante a credit note reversed', async () => {
      // It stays a sale of its period (607) and its note is the record of the reversal.
      expect(await fileOf(annulled608, dataset({ sales: [sale()] }))).toBe('608|131190316|202608|0');
    });
  });

  /**
   * Written from the DGII's «Herramienta de Envío Formato 609» v2018.5.0 (its «Generar Archivo»
   * macro and «Listas» sheet), not from the generator: header `609|RNC|AAAAMM|n`, then thirteen fields.
   */
  describe('609 — pagos al exterior', () => {
    const foreign = (overrides: Partial<ReturnPurchaseRecord> = {}) =>
      purchase({
        reference: 'bill-2',
        supplierName: 'Global Services, LLC',
        supplierTaxId: '12-3456789',
        supplierCountry: 'US',
        // A supplier abroad issues no NCF: the payment is supported by its own invoice (QA-22).
        fiscalNumber: null,
        supplierDocumentNumber: 'INV-2026/0815',
        date: '2026-08-20',
        paidOn: '2026-08-25',
        fiscalAttributes: { foreignServiceDetail: '21', foreignRelatedParty: '0' },
        paymentFiscalCode: null,
        servicesAmount: 5000,
        goodsAmount: 0,
        taxAmount: 0,
        incomeTaxWithheld: 1350,
        total: 5000,
        ...overrides,
      });

    it('writes the thirteen fields of the DGII tool', async () => {
      const body = await fileOf(foreign609, dataset({ foreign: [foreign()] }));
      const [header, row] = body.split('\r\n');
      expect(header).toBe('609|131190316|202608|1');
      // name | 2 company (fees to companies) | NIT | 840 USA | 2 | 21 | not related | number | date | billed | paid | base | ISR
      expect(row).toBe('Global Services LLC|2|123456789|840|2|21|0|INV20260815|20260820|5000|20260825|5000|1350');
    });

    it('leaves the retention date empty and the base at zero when nothing was withheld', async () => {
      const body = await fileOf(foreign609, dataset({ foreign: [foreign({ incomeTaxWithheld: 0 })] }));
      const boxes = body.split('\r\n')[1].split('|');
      expect(boxes).toHaveLength(13);
      // Renta presunta and ISR retenido are required by the tool (zero, never blank).
      expect(boxes.slice(10)).toEqual(['', '0', '0']);
    });

    it('dates the retention in the reported month when the payment falls in another', async () => {
      const body = await fileOf(foreign609, dataset({ foreign: [foreign({ paidOn: '2026-09-02' })] }));
      expect(body.split('\r\n')[1].split('|')[10]).toBe('20260820');
    });

    it('takes the kind of payee from the bill when the service does not fix it', async () => {
      const row = (await fileOf(
        foreign609,
        dataset({ foreign: [foreign({ fiscalAttributes: { foreignServiceDetail: '52', foreignRelatedParty: '1', foreignPayeeKind: '1' } })] }),
      )).split('\r\n')[1].split('|');
      expect(row.slice(1, 7)).toEqual(['1', '123456789', '840', '5', '52', '1']);
    });

    describe('field 8 is the document that supports the payment (instructivo, step 8; QA-22)', () => {
      const field8 = async (overrides: Partial<ReturnPurchaseRecord>) =>
        (await fileOf(foreign609, dataset({ foreign: [foreign(overrides)] }))).split('\r\n')[1].split('|')[7];

      it('is the supplier’s own invoice, contract or receipt when the payment has no comprobante', async () => {
        await expect(field8({ fiscalNumber: null, supplierDocumentNumber: 'INV-2026-1202' })).resolves.toBe('INV20261202');
      });

      it('is still the supplier’s document when the company also issued its comprobante', async () => {
        await expect(field8({ fiscalNumber: 'E470000000001', supplierDocumentNumber: 'INV-9' })).resolves.toBe('INV9');
      });

      it('is the comprobante the company issued for the payment (B17, E47) when no supplier document was recorded', async () => {
        await expect(field8({ fiscalNumber: 'B1700000001', supplierDocumentNumber: null })).resolves.toBe('B1700000001');
      });

      it('is the comprobante when the supplier’s number cannot be written whole in thirty characters', async () => {
        await expect(field8({ fiscalNumber: 'E470000000002', supplierDocumentNumber: 'X'.repeat(31) })).resolves.toBe('E470000000002');
      });
    });

    it('refuses the file and names the payments with missing fields, instead of guessing them', async () => {
      const result = await foreign609.build(
        dataset({
          foreign: [
            foreign({ reference: 'bill-3', fiscalNumber: null, supplierDocumentNumber: null, supplierCountry: null, fiscalAttributes: { foreignServiceDetail: '52' } }),
          ],
        }),
        {},
      );
      expect(result).toEqual({
        refusal: {
          messageKey: 'compliance.report_609_payment_incomplete',
          params: { count: 1, bills: 'bill-3 (Global Services, LLC: 2, 4, 7, 8)' },
        },
      });
    });
  });

  /**
   * What the Tesorería de la Seguridad Social is told about the month's payroll.
   *
   * These were a service of the payroll module with their own HTTP routes, so a Dominican filing
   * lived in payroll and the module knew the names of four funds.
   */
  describe('TSS — seguridad social', () => {
    // Ana's cédula passes its check digit; Luis has only an NSS.
    const payslip = (overrides: Partial<ReturnPayslipRecord> = {}): ReturnPayslipRecord => ({
      employeeId: 'emp-ana',
      employeeName: 'Ana Pérez',
      socialSecurityNumber: '12345678901',
      identity: { documentType: 'CEDULA', documentCountry: 'DO', number: '001-0000001-7' },
      contributoryBase: 50_000,
      taxableEarnings: 50_000,
      yearEndBonus: 0,
      hiredOn: '2024-01-15',
      terminatedOn: null,
      contributions: [
        { code: 'AFP', employeeAmount: 1437.5, employerAmount: 3550, appliedBase: 50_000 },
        { code: 'SFS', employeeAmount: 1520, employerAmount: 3545, appliedBase: 50_000 },
        { code: 'SRL', employeeAmount: 0, employerAmount: 550, appliedBase: 50_000 },
        { code: 'INFOTEP', employeeAmount: 0, employerAmount: 500, appliedBase: 50_000 },
      ],
      ...overrides,
    });
    const luis = (overrides: Partial<ReturnPayslipRecord> = {}) =>
      payslip({ employeeId: 'emp-luis', employeeName: 'Luis Gómez', socialSecurityNumber: '40212345', identity: null, ...overrides });

    const linesOf = (body: string) => {
      expect(body.endsWith('\r\n')).toBe(true);
      return body.slice(0, -2).split('\r\n');
    };
    /** A field of a positional record, by the instructivo's 1-based «desde» and «hasta». */
    const field = (line: string, from: number, to: number) => line.slice(from - 1, to);
    const money16 = (value: string) => value.padStart(16, '0');

    it('builds the autodeterminación in the TSS layout: header, one detail per worker, summary', async () => {
      const lines = linesOf(await fileOf(suir, dataset({ payslips: [payslip(), luis()] })));
      expect(lines).toHaveLength(4);
      // E + AM + the RNC right-justified in 11 + MMAAAA.
      expect(lines[0]).toBe('EAM  131190316082026');
      // S + header, two details and summary.
      expect(lines[3]).toBe('S000004');

      const ana = lines[1];
      expect(ana).toHaveLength(312);
      expect(field(ana, 1, 1)).toBe('D');
      expect(field(ana, 2, 4)).toBe('001');
      expect(field(ana, 5, 5)).toBe('C');
      expect(field(ana, 6, 30)).toBe('00100000017'.padEnd(25, ' '));
      // Names, sex and birth date only for a worker without cédula or NSS.
      expect(field(ana, 31, 169).trim()).toBe('');
      expect(field(ana, 170, 185)).toBe(money16('50000.00'));
      // Salario ISR and Salario INFOTEP equal to the Salario SS: reported as zero.
      expect(field(ana, 202, 217)).toBe(money16('0.00'));
      expect(field(ana, 234, 244)).toBe(' '.repeat(11));
      expect(field(ana, 261, 276)).toBe('0000000000000.00');
      expect(field(ana, 293, 308)).toBe(money16('0.00'));
      expect(field(ana, 309, 312)).toBe('0001');

      expect(field(lines[2], 5, 30)).toBe('N' + '40212345'.padEnd(25, ' '));
    });

    it('states the salary subject to ISR and to INFOTEP when they differ from the SDSS salary', async () => {
      const slip = payslip({
        taxableEarnings: 62_500.5,
        contributions: [{ code: 'INFOTEP', employeeAmount: 0, employerAmount: 600, appliedBase: 60_000 }],
      });
      const [, ana] = linesOf(await fileOf(suir, dataset({ payslips: [slip] })));
      expect(field(ana, 202, 217)).toBe(money16('62500.50'));
      expect(field(ana, 293, 308)).toBe(money16('60000.00'));
    });

    it('declares each worker once, however many runs paid them in the month', async () => {
      const half = payslip({
        contributoryBase: 25_000,
        taxableEarnings: 25_000,
        contributions: [{ code: 'INFOTEP', employeeAmount: 0, employerAmount: 250, appliedBase: 25_000 }],
      });
      const lines = linesOf(await fileOf(suir, dataset({ payslips: [half, half, luis()] })));
      expect(lines).toHaveLength(4);
      expect(field(lines[1], 170, 185)).toBe(money16('50000.00'));
      expect(field(lines[1], 293, 308)).toBe(money16('0.00'));
    });

    it('declares the regalía pascual in its exempt segment, not as salary', async () => {
      const bonus = payslip({
        contributoryBase: 0,
        taxableEarnings: 0,
        yearEndBonus: 50_000,
        contributions: [{ code: 'INFOTEP', employeeAmount: 250, employerAmount: 0, appliedBase: 50_000 }],
      });
      const [, ana] = linesOf(await fileOf(suir, dataset({ period: { year: 2026, month: 12 }, payslips: [payslip({ hiredOn: '2024-01-15' }), bonus] })));
      expect(ana).toHaveLength(312 + 18);
      expect(field(ana, 170, 185)).toBe(money16('50000.00'));
      expect(field(ana, 261, 276)).toBe('0000000000000.00');
      expect(ana.slice(312)).toBe('01' + money16('50000.00'));
    });

    it('marks who joined or left in the period', async () => {
      const lines = linesOf(
        await fileOf(suir, dataset({ payslips: [payslip({ hiredOn: '2026-08-10' }), luis({ terminatedOn: '2026-08-20' })] })),
      );
      expect(field(lines[1], 309, 312)).toBe('0009');
      expect(field(lines[2], 309, 312)).toBe('0010');
    });

    it('builds a retroactive one and names the file as the TSS template does', async () => {
      const result = await suir.build(dataset({ payslips: [payslip()] }), { proceso: 'AR', claveNomina: '2' });
      expect(result.file?.startsWith('EAR  131190316082026\r\nD002C')).toBe(true);
      const period = { year: 2026, month: 8, from: '2026-08-01', to: '2026-08-31' };
      const filer = { taxId: '131-19031-6', legalName: 'X', country: 'DO', taxpayerKind: 'company' as const, fiscalProfile: {} };
      expect(suir.fileName(period, { filer, options: { proceso: 'AR' } })).toBe('AR_131190316_082026.txt');
      expect(suir.fileName(period, { filer, options: {} })).toBe('AM_131190316_082026.txt');
      expect(novedades.fileName(period, { filer, options: {} })).toBe('NV_131190316_082026.txt');
    });

    it('refuses a payroll key that is not three digits', async () => {
      const result = await suir.build(dataset({ payslips: [payslip()] }), { claveNomina: 'A1' });
      expect(result.refusal).toEqual({ messageKey: 'returns.do.tss_payroll_key_invalid' });
    });

    it('refuses a worker the TSS could not identify, naming them', async () => {
      const result = await suir.build(dataset({ payslips: [payslip(), luis({ employeeName: 'Sin Documento', employeeId: 'x', socialSecurityNumber: null })] }), {});
      expect(result.refusal).toEqual({ messageKey: 'returns.do.tss_employee_id_missing', params: { count: 1, employees: 'Sin Documento' } });
    });

    it('refuses a cédula that fails its check digit when there is no NSS to fall back on', async () => {
      const wrong = payslip({ socialSecurityNumber: null, identity: { documentType: 'CEDULA', documentCountry: 'DO', number: '00100000010' } });
      const result = await suir.build(dataset({ payslips: [wrong] }), {});
      expect(result.refusal).toEqual({ messageKey: 'returns.do.tss_cedula_invalid', params: { count: 1, employees: 'Ana Pérez' } });
      // With an NSS, the worker is declared by it.
      const [, line] = linesOf(await fileOf(suir, dataset({ payslips: [payslip({ identity: wrong.identity })] })));
      expect(field(line, 5, 5)).toBe('N');
    });

    it('refuses a worker with only a passport, whose sex and birth date the product does not hold', async () => {
      const foreign = payslip({ socialSecurityNumber: null, identity: { documentType: 'PASSPORT', documentCountry: 'XX', number: 'AB123456' } });
      const result = await suir.build(dataset({ payslips: [foreign] }), {});
      expect(result.refusal?.messageKey).toBe('returns.do.tss_passport_data_missing');
    });

    it('refuses to declare a period nothing was approved for', async () => {
      // Declaring a calculation nobody was paid is the one thing this filing must never do.
      const result = await suir.build(dataset(), {});
      expect(result.refusal).toMatchObject({ messageKey: 'returns.do.tss_requires_approved_run' });
    });

    it('reports who joined, who left and whose salary changed, with the period’s figures', async () => {
      const event = (kind: 'HIRE' | 'TERMINATION' | 'SALARY_CHANGE', employeeId: string, employeeName: string, socialSecurityNumber: string, effectiveDate: string) => ({
        kind, employeeId, employeeName, socialSecurityNumber, effectiveDate, salary: kind === 'SALARY_CHANGE' ? 60_000 : null, currencyCode: null,
        identity: null,
      });
      const lines = linesOf(
        await fileOf(
          novedades,
          dataset({
            payslips: [payslip({ hiredOn: '2026-08-03', contributoryBase: 47_000, taxableEarnings: 47_000 }), luis()],
            events: [
              { ...event('HIRE', 'emp-ana', 'Ana Pérez', '12345678901', '2026-08-03'), identity: payslip().identity },
              event('SALARY_CHANGE', 'emp-luis', 'Luis Gómez', '40212345', '2026-08-15'),
            ],
          }),
        ),
      );
      expect(lines[0]).toBe('ENV  131190316082026');
      expect(lines[3]).toBe('S000004');
      const [ana, luisLine] = [lines[1], lines[2]];
      expect(ana).toHaveLength(330);
      expect(field(ana, 2, 4)).toBe('001');
      expect(field(ana, 5, 6)).toBe('IN');
      expect(field(ana, 7, 14)).toBe('03082026');
      expect(field(ana, 15, 22)).toBe(' '.repeat(8));
      expect(field(ana, 23, 48)).toBe('C' + '00100000017'.padEnd(25, ' '));
      expect(field(ana, 188, 203)).toBe(money16('47000.00'));
      expect(field(ana, 279, 294)).toBe('0000000000000.00');
      expect(field(ana, 327, 330)).toBe('0009');
      expect(field(luisLine, 5, 6)).toBe('AD');
      expect(field(luisLine, 23, 23)).toBe('N');
      expect(field(luisLine, 327, 330)).toBe('0001');
    });

    it('refuses a novedad for a worker with no approved payslip in the period', async () => {
      const result = await novedades.build(
        dataset({
          events: [{ kind: 'TERMINATION', employeeId: 'emp-sara', employeeName: 'Sara Díaz', socialSecurityNumber: '1', effectiveDate: '2026-08-28', salary: null, currencyCode: null }],
        }),
        {},
      );
      expect(result.refusal).toEqual({ messageKey: 'returns.do.tss_novedad_without_payslip', params: { count: 1, employees: 'Sara Díaz' } });
      expect((await novedades.build(dataset(), {})).refusal).toEqual({ messageKey: 'returns.do.tss_no_novedades' });
    });

    it('needs the right to read payroll, which reading a sales return is not', () => {
      expect(suir.permission).toBe('payroll:view');
      expect(novedades.permission).toBe('payroll:view');
      expect(sales607.permission).toBeUndefined();
    });
  });

  describe('amounts as the DGII\'s tool writes them (audit 2026-12-18, R-10)', () => {
    // The tool prints each cell with `Trim(.Cells(...))`: VBA's `CStr` of the number, with the
    // decimal separator it forces to «.» (Formato 606, `GenerarArchivo` and `SetLocaleInfo`). The
    // product wrote `1000.00` where the tool writes `1000`, and `0.00` where it leaves a cell blank.
    it('writes the cents the amount has, and no more', () => {
      expect(dgiiAmount(1000)).toBe('1000');
      expect(dgiiAmount(1180.5)).toBe('1180.5');
      expect(dgiiAmount(0.07)).toBe('0.07');
      expect(dgiiAmount(123456789.12)).toBe('123456789.12');
      // Rounded to the cent first, half away from zero, as the ledger rounds.
      expect(dgiiAmount(2.675)).toBe('2.68');
      expect(dgiiAmount(0.004)).toBe('0');
      expect(dgiiAmount(-0)).toBe('0');
    });

    it('leaves blank, without an amount, a column the tool lets stay empty', () => {
      expect(optionalAmount(0)).toBe('');
      expect(optionalAmount(0.004)).toBe('');
      expect(optionalAmount(54)).toBe('54');
    });
  });

  it('declares what each filing is, for the door that offers it', () => {
    expect([purchases606, sales607, annulled608, foreign609].map((filing) => filing.code)).toEqual(['606', '607', '608', '609']);
    for (const filing of [purchases606, sales607, annulled608, foreign609]) {
      expect(filing.periodicity).toBe('MONTHLY');
      expect(filing.tracked).toBe(true);
      expect(filing.mediaType).toContain('text/plain');
      // The name the DGII's tool gives the file: `DGII_F_<formato>_<RNC>_<AAAAMM>` (R-10).
      const period = { year: 2026, month: 8, from: '2026-08-01', to: '2026-08-31' };
      const filer = { taxId: '131-19031-6', legalName: 'QA', country: 'DO', taxpayerKind: 'company' as const, fiscalProfile: {} };
      expect(filing.fileName(period, { filer, options: {} })).toBe(`DGII_F_${filing.code}_131190316_202608.txt`);
    }
  });
});
