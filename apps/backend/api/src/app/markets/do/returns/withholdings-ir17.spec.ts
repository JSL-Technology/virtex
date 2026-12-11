import type { ReturnDataset, ReturnPurchaseRecord } from '../../contracts';
import { withholdingsIr17 } from './withholdings-ir17';

/**
 * The IR-17 draft: the income tax withheld in the month, grouped by concept and by the rate the DGII
 * publishes for it (guía «Retenciones ISR ITBIS», diciembre 2026), numbering only the boxes the DGII
 * confirmed (17, 18 and 24).
 */
describe('DGII IR-17 — borrador de otras retenciones', () => {
  const purchase = (
    overrides: Partial<ReturnPurchaseRecord> = {},
  ): ReturnPurchaseRecord => ({
    kind: 'bill',
    reference: 'CXP-1',
    supplierName: 'Suplidor SRL',
    supplierTaxId: '130862346',
    supplierCountry: 'DO',
    fiscalNumber: 'E310000000101',
    modifiedFiscalNumber: null,
    date: '2026-08-10',
    paidOn: '2026-08-12',
    fiscalAttributes: { purchaseCategory: '02', isrRetentionType: '02' },
    paymentFiscalCode: '01',
    servicesAmount: 10000,
    goodsAmount: 0,
    taxAmount: 1800,
    taxWithheld: 0,
    taxProportional: 0,
    taxToCost: 0,
    incomeTaxWithheld: 1500,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 11800,
    ...overrides,
  });

  const dataset = (
    purchases: readonly ReturnPurchaseRecord[],
    foreign: readonly ReturnPurchaseRecord[] = [],
    month = 8,
  ): ReturnDataset => ({
    filer: {
      taxId: '131-24675-3',
      legalName: 'Empresa SRL',
      country: 'DO',
      fiscalProfile: {},
    },
    period: {
      year: 2026,
      month,
      from: `2026-${String(month).padStart(2, '0')}-01`,
      to: `2026-${String(month).padStart(2, '0')}-28`,
    },
    sales: async () => [],
    purchases: async () => purchases,
    foreignPurchases: async () => foreign,
    accounts: async () => [],
    journals: async () => [],
    payslips: async () => [],
    employeeEvents: async () => [],
    withholdingsSuffered: async () => [],
  });

  const build = async (data: ReturnDataset) => {
    const result = await withholdingsIr17.build(data, {});
    if (!('file' in result))
      throw new Error(`refused: ${JSON.stringify(result)}`);
    return {
      text: result.file as string,
      records: 'records' in result ? result.records : undefined,
      lines: (result.file as string).split('\r\n'),
    };
  };

  it('is a monthly, untracked draft', () => {
    expect(withholdingsIr17.code).toBe('IR-17');
    expect(withholdingsIr17.periodicity).toBe('MONTHLY');
    expect(withholdingsIr17.tracked).toBe(false);
    expect(
      withholdingsIr17.fileName({
        year: 2026,
        month: 8,
        from: '2026-08-01',
        to: '2026-08-31',
      }),
    ).toBe('IR-17_borrador_202608.txt');
  });

  it('groups the domestic withholdings by the 606 type and the rate in force (Ley 30-26 from July 2026)', async () => {
    const { lines, records } = await build(
      dataset([
        purchase(),
        purchase({
          reference: 'CXP-2',
          fiscalNumber: 'E310000000102',
          servicesAmount: 20000,
          incomeTaxWithheld: 3000,
        }),
        // Rentas presuntas: 3 % since Ley 30-26, box 17.
        purchase({
          reference: 'CXP-3',
          fiscalNumber: 'E310000000103',
          servicesAmount: 50000,
          incomeTaxWithheld: 1500,
          fiscalAttributes: { isrRetentionType: '04' },
        }),
        // No withholding: not in the IR-17.
        purchase({
          reference: 'CXP-4',
          fiscalNumber: 'E310000000104',
          incomeTaxWithheld: 0,
        }),
        // A credit note is not a payment.
        purchase({
          kind: 'credit_note',
          reference: 'NC-1',
          fiscalNumber: 'E340000000001',
          incomeTaxWithheld: 100,
        }),
      ]),
    );
    expect(records).toBe(3);
    expect(lines[0]).toBe('BORRADOR IR-17 — RNC 131246753 — período 202608');
    expect(lines).toContain(
      '—|Honorarios por servicios independientes|CT art. 309 b)|15 %|30000.00|4500.00|2',
    );
    expect(lines).toContain(
      '17|Otras rentas (rentas presuntas)|Reglamento 139-98, art. 70|3 %|50000.00|1500.00|1',
    );
    expect(lines).toContain('—|Total otras retenciones|||80000.00|6000.00|3');
    expect(lines).toContain(
      '—|Total a pagar por otras retenciones (sin retribuciones, recargos ni intereses)|6000.00',
    );
    // Every rate matches: no warning beyond the fixed notices.
    expect(lines.filter((line) => line.startsWith('- E31'))).toEqual([]);
  });

  it('applies the rate before Ley 30-26 to a payment made before July 2026', async () => {
    const { lines } = await build(
      dataset(
        [
          purchase({
            date: '2026-06-02',
            paidOn: '2026-06-20',
            incomeTaxWithheld: 1000,
          }),
        ],
        [],
        6,
      ),
    );
    expect(lines).toContain(
      '—|Honorarios por servicios independientes|CT art. 309 b)|10 %|10000.00|1000.00|1',
    );
  });

  it('names a withholding whose rate differs from the one in force, and declares what was withheld', async () => {
    const { lines } = await build(
      dataset([purchase({ incomeTaxWithheld: 1000 })]),
    );
    expect(lines).toContain(
      '—|Honorarios por servicios independientes|CT art. 309 b)|15 %|10000.00|1000.00|1',
    );
    const warning = lines.find((line) => line.startsWith('- E310000000101'));
    expect(warning).toContain('se retuvieron 1000.00 sobre 10000.00 (10 %)');
    expect(warning).toContain('15 %');
  });

  it('refuses while a withholding states no type, naming the bills', async () => {
    const result = await withholdingsIr17.build(
      dataset([purchase({ fiscalAttributes: {} })]),
      {},
    );
    expect(result).toEqual({
      refusal: {
        messageKey: 'compliance.do.report_ir17_retention_type_missing',
        params: { count: 1, documents: 'E310000000101 (Suplidor SRL)' },
      },
    });
  });

  it('leaves out a withholding not yet paid in the period, as the 606 does', async () => {
    const { records, lines } = await build(
      dataset([
        purchase({ paidOn: null }),
        purchase({ reference: 'CXP-9', paidOn: '2026-09-03' }),
      ]),
    );
    expect(records).toBe(0);
    expect(lines).toContain(
      '—|Sin retenciones de ISR registradas en el período|—|—|0.00|0.00|0',
    );
  });

  it('classifies payments abroad by the concept on the bill: 15 % digital services, 30 % in box 24 over RD$1,000 million', async () => {
    const abroad = (overrides: Partial<ReturnPurchaseRecord>) =>
      purchase({
        supplierCountry: 'US',
        supplierTaxId: null,
        fiscalNumber: null,
        taxAmount: 0,
        paidOn: null,
        ...overrides,
      });
    const { lines, records } = await build(
      dataset(
        [
          abroad({
            reference: 'EXT-0',
            incomeTaxWithheld: 15000,
            servicesAmount: 100000,
            fiscalAttributes: { foreignWithholdingConcept: 'DIGITAL' },
          }),
        ],
        [
          abroad({
            reference: 'EXT-1',
            incomeTaxWithheld: 15000,
            servicesAmount: 100000,
            fiscalAttributes: { foreignWithholdingConcept: 'DIGITAL' },
          }),
          abroad({
            reference: 'EXT-2',
            incomeTaxWithheld: 360_000_000,
            servicesAmount: 1_200_000_000,
            fiscalAttributes: { foreignWithholdingConcept: 'GENERAL' },
          }),
          abroad({
            reference: 'EXT-3',
            incomeTaxWithheld: 2700,
            servicesAmount: 10000,
            fiscalAttributes: { foreignWithholdingConcept: 'GENERAL' },
          }),
          abroad({
            reference: 'EXT-4',
            incomeTaxWithheld: 500,
            servicesAmount: 5000,
            fiscalAttributes: {},
          }),
        ],
      ),
    );
    // The domestic list's bill abroad is the 609's, not counted twice.
    expect(records).toBe(4);
    expect(lines).toContain(
      '—|Software, publicidad en línea y datos pagados al exterior|CT art. 305-2 (Ley 30-26 art. 22)|15 %|100000.00|15000.00|1',
    );
    expect(lines).toContain(
      '24|Remesas al exterior|CT art. 305; Ley 30-26 art. 20 (más de RD$1.000 millones)|30 %|1200000000.00|360000000.00|1',
    );
    expect(lines).toContain(
      '—|Remesas al exterior|CT art. 305; Ley 30-26 art. 20 (más de RD$1.000 millones)|27 %|10000.00|2700.00|1',
    );
    expect(lines).toContain(
      '—|Pagos al exterior sin concepto indicado|CT art. 305|ver aviso|5000.00|500.00|1',
    );
    expect(
      lines.some(
        (line) =>
          line.startsWith('- EXT-4') &&
          line.includes('no tiene una tasa única publicada'),
      ),
    ).toBe(true);
  });
});
