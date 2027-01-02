import type { ReturnDataset, ReturnPurchaseRecord } from '../../contracts';
import { withholdingsIr17 } from './withholdings-ir17';

/**
 * The IR-17 draft, box by box, against the DGII's template «IR-17 Versión 2026, desde julio 2026»:
 * every expected box, label and rate below is the template's.
 */
describe('DGII IR-17 — borrador de otras retenciones', () => {
  const purchase = (
    overrides: Partial<ReturnPurchaseRecord> = {},
  ): ReturnPurchaseRecord => ({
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
    paidOn: '2026-08-12',
    fiscalAttributes: { purchaseCategory: '02', isrRetentionType: '02' },
    withholdingRegimeCodes: [],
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
      taxpayerKind: 'company',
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

  it('places the domestic withholdings in the form’s boxes by the 606 type, at the rate in force (Ley 30-26 from July 2026)', async () => {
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
    expect(lines).toContain('2|Honorarios por servicios independientes|30000.00|15 %|4500.00|4500.00|2');
    expect(lines).toContain('17|Otras rentas (Decreto 139-98, art. 70 lit. a y b)|50000.00|3 %|1500.00|1500.00|1');
    // Every box of section II is listed, the empty ones at zero, as the form shows them.
    expect(lines).toContain('3|Premios (Ley 253-12)|0.00|25 %|0.00|0.00|0');
    expect(lines.filter((line) => /^([1-9]|1\d|2[0-4])\|/.test(line))).toHaveLength(24);
    expect(lines).toContain('25|Total otras retenciones (casillas 1 a 24)|||6000.00|6000.00|3');
    expect(lines).toContain('27|Total de otras retenciones (25+26)|6000.00');
    expect(lines).toContain('29|Impuesto a pagar (27+28)|6000.00');
    expect(lines).toContain('33|Diferencia a pagar (29-30-31-32, si es positiva)|6000.00');
    expect(lines).toContain('37|Total a pagar (33+35+36), sin recargos ni intereses|6000.00');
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
    expect(lines).toContain('2|Honorarios por servicios independientes|10000.00|10 %|1000.00|1000.00|1');
    // The boxes Ley 30-26 created do not apply to a period before it.
    expect(lines).toContain('22|Regalías o derechos pagados a no residentes (art. 305-1, Ley 30-26)|0.00|no aplica|0.00|0.00|0');
  });

  it('names a withholding whose rate differs from the one in force, and declares what was withheld', async () => {
    const { lines } = await build(
      dataset([purchase({ incomeTaxWithheld: 1000 })]),
    );
    expect(lines).toContain('2|Honorarios por servicios independientes|10000.00|15 %|1500.00|1000.00|1');
    const warning = lines.find((line) => line.startsWith('- E310000000101'));
    expect(warning).toContain('se retuvieron 1000.00 sobre un monto imponible de 10000.00 (10 %)');
    expect(warning).toContain('La OFV calculará 1500.00');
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
    expect(lines).toContain('25|Total otras retenciones (casillas 1 a 24)|||0.00|0.00|0');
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
      '23|Licencias de software, publicidad en línea y almacenamiento de datos a no residentes (art. 305-2, Ley 30-26)|100000.00|15 %|15000.00|15000.00|1',
    );
    expect(lines).toContain('24|Remesas al exterior mayores a RD$1,000 millones (Ley 30-26)|1200000000.00|30 %|360000000.00|360000000.00|1');
    expect(lines).toContain('10|Remesas al exterior (Ley 253-12)|10000.00|27 %|2700.00|2700.00|1');
    expect(lines).toContain('—|Pagos al exterior sin concepto indicado|5000.00|ver aviso|—|500.00|1');
    expect(lines.some((line) => line.startsWith('- EXT-4') && line.includes('no tiene casilla en el formulario'))).toBe(true);
  });

  it('tells box 16 from box 18 by the rate withheld under the 606’s type 03', async () => {
    const { lines } = await build(
      dataset([
        purchase({ fiscalAttributes: { isrRetentionType: '03' }, incomeTaxWithheld: 1500 }),
        purchase({ reference: 'CXP-2', fiscalNumber: 'E310000000102', fiscalAttributes: { isrRetentionType: '03' }, incomeTaxWithheld: 300 }),
      ]),
    );
    expect(lines).toContain('16|Otras rentas (Ley 11-92, art. 309 lit. f, modificado por Ley 30-26)|10000.00|15 %|1500.00|1500.00|1');
    expect(lines).toContain('18|Otras retenciones (Norma 07-2007, modificado por Ley 30-26)|10000.00|3 %|300.00|300.00|1');
  });

  it('declares freight abroad on 10 % of the payment, and interest by the kind of payee', async () => {
    const abroad = (overrides: Partial<ReturnPurchaseRecord>) =>
      purchase({ supplierCountry: 'US', supplierTaxId: null, fiscalNumber: null, taxAmount: 0, paidOn: null, ...overrides });
    const { lines } = await build(
      dataset(
        [],
        [
          abroad({ reference: 'EXT-F', servicesAmount: 100000, incomeTaxWithheld: 2700, fiscalAttributes: { foreignWithholdingConcept: 'FREIGHT' } }),
          abroad({ reference: 'EXT-I', servicesAmount: 10000, incomeTaxWithheld: 1000, fiscalAttributes: { foreignWithholdingConcept: 'INTEREST', foreignPayeeKind: '1' } }),
          abroad({ reference: 'EXT-J', servicesAmount: 10000, incomeTaxWithheld: 1000, fiscalAttributes: { foreignWithholdingConcept: 'INTEREST', foreignPayeeKind: '2' } }),
        ],
      ),
    );
    expect(lines).toContain('10|Remesas al exterior (Ley 253-12)|10000.00|27 %|2700.00|2700.00|1');
    expect(lines).toContain('8|Intereses a personas físicas no residentes (Ley 253-12)|10000.00|10 %|1000.00|1000.00|1');
    expect(lines).toContain('6|Intereses a personas jurídicas o entidades no residentes (Ley 253-12)|10000.00|10 %|1000.00|1000.00|1');
    expect(lines.filter((line) => line.startsWith('- EXT-'))).toEqual([]);
  });
});
