import type { ReturnAccountRecord, ReturnDataset, ReturnWithholdingSuffered, TaxpayerKindValue } from '../../contracts';
import { incomeTaxIr1, ir1LiquidatedTax, IR1_EXEMPTION_2017_2026 } from './income-tax-ir1';

/**
 * Figures checked by hand against the formulas of the DGII's template «Formulario IR-1-2018.xls»
 * (sheet IR-1, cells V22, AC26, AC28; sheet Anticipos, F15–F23), archived as DEC-09a.
 */
describe('DGII IR-1 — borrador de la declaración anual de personas físicas', () => {
  const CEDULA = '00100000017';

  const account = (code: string, type: ReturnAccountRecord['type'], category: ReturnAccountRecord['category'], closingBalance: number, resultMovement = 0): ReturnAccountRecord => ({
    code,
    name: `Cuenta ${code}`,
    nature: type === 'ASSET' || type === 'EXPENSE' ? 'DEBIT' : 'CREDIT',
    groupingCode: null,
    openingBalance: 0,
    debit: 0,
    credit: 0,
    closingBalance,
    type,
    category,
    postable: true,
    resultMovement,
  });

  // A professional who reports no cost or expense: RD$1,000,000 of fees.
  const FEES_ONLY: ReturnAccountRecord[] = [
    account('1101', 'ASSET', 'CURRENT_ASSET', 1_000_000),
    account('3201', 'EQUITY', 'RETAINED_EARNINGS', -1_000_000),
    account('4101', 'REVENUE', 'OPERATING_REVENUE', 0, -1_000_000),
  ];
  // A shop: RD$2,000,000 of sales and RD$1,200,000 of costs and expenses.
  const SHOP: ReturnAccountRecord[] = [
    account('1101', 'ASSET', 'CURRENT_ASSET', 800_000),
    account('3201', 'EQUITY', 'RETAINED_EARNINGS', -800_000),
    account('4101', 'REVENUE', 'OPERATING_REVENUE', 0, -2_000_000),
    account('5101', 'EXPENSE', 'COST_OF_GOODS_SOLD', 0, 1_000_000),
    account('6101', 'EXPENSE', 'OPERATING_EXPENSE', 0, 200_000),
  ];

  const withholding = (payerType: ReturnWithholdingSuffered['payerType'], incomeTaxWithheld: number): ReturnWithholdingSuffered => ({
    payerTaxId: '401007551',
    payerTaxIdType: 'RNC',
    payerTaxIdCountry: 'DO',
    payerName: 'Cliente',
    payerType,
    fiscalNumber: 'E310000000001',
    issueDate: '2026-02-20',
    withheldOn: '2026-03-15',
    incomeTaxWithheld,
    taxWithheld: 0,
    method: 'TRANSFER',
    reference: null,
    bankName: null,
  });

  const dataset = (
    accounts: readonly ReturnAccountRecord[],
    withholdings: readonly ReturnWithholdingSuffered[] = [],
    year = 2026,
    taxId = CEDULA,
    taxpayerKind: TaxpayerKindValue = 'individual',
  ): ReturnDataset => ({
    filer: { taxId, legalName: 'Persona Física', country: 'DO', taxpayerKind, fiscalProfile: {} },
    period: { year, month: 12, from: `${year}-01-01`, to: `${year}-12-31`, months: 12 },
    sales: async () => [],
    purchases: async () => [],
    foreignPurchases: async () => [],
    accounts: async () => accounts,
    journals: async () => [],
    payslips: async () => [],
    employeeEvents: async () => [],
    withholdingsSuffered: async () => withholdings,
  });

  const fileOf = async (data: ReturnDataset, options: Record<string, string> = {}) => {
    const result = await incomeTaxIr1.build(data, options);
    if (!result.file) throw new Error(`refused: ${result.refusal?.messageKey}`);
    return result.file;
  };
  /** Box → amount, for the lines that carry one; the Anexo's boxes are read after its heading. */
  const boxes = (file: string, from = 0): Map<string, string> =>
    new Map(
      file
        .split('\r\n')
        .slice(from)
        .map((line) => line.split('|'))
        .filter((cells) => cells.length >= 3)
        .map((cells) => [cells[0], cells[2]] as [string, string]),
    );

  it('is annual, closing in December, and untracked', () => {
    expect(incomeTaxIr1.code).toBe('IR-1');
    expect(incomeTaxIr1.periodicity).toBe('ANNUAL');
    expect(incomeTaxIr1.closingMonths).toEqual([12]);
    expect(incomeTaxIr1.tracked).toBe(false);
  });

  it('warns a shop, and not a professional, about the inventory method the Code asks for (art. 303)', async () => {
    expect(await fileOf(dataset(SHOP))).toContain('antes de llenar las casillas 15 a 20 del Anexo B');
    expect(await fileOf(dataset(FEES_ONLY))).not.toContain('UEPS');
  });

  describe('box 11: the template’s scale', () => {
    it('with the exención taken in box 6, applies the scale less RD$416,220', () => {
      expect(ir1LiquidatedTax(0, true)).toBe(0);
      expect(ir1LiquidatedTax(208_109, true)).toBe(31_216.35);
      expect(ir1LiquidatedTax(450_903, true)).toBe(79_775.15);
    });

    it('without it, taxes from the first peso', () => {
      expect(ir1LiquidatedTax(624_329, false)).toBe(93_649.35);
      expect(ir1LiquidatedTax(867_123, false)).toBe(142_208.15);
    });

    it('for a filer without costs, matches art. 296 on the income within a peso', () => {
      // Art. 296 (2017–2026): 79,776 + 25 % of the excess over 867,123.01.
      for (const income of [500_000, 700_000, 1_000_000, 3_000_000]) {
        const law =
          income <= 416_220.0
            ? 0
            : income <= 624_329
              ? 0.15 * (income - 416_220.01)
              : income <= 867_123
                ? 31_216 + 0.2 * (income - 624_329.01)
                : 79_776 + 0.25 * (income - 867_123.01);
        expect(Math.abs(ir1LiquidatedTax(income - IR1_EXEMPTION_2017_2026, true) - law)).toBeLessThan(1);
      }
    });
  });

  it('gives the exención to a filer who reports no cost or expense', async () => {
    const box = boxes(await fileOf(dataset(FEES_ONLY)));
    expect(box.get('A')).toBe('1000000.00');
    expect(box.get('1')).toBe('1000000.00');
    expect(box.get('6')).toBe('416220.00');
    expect(box.get('10')).toBe('583780.00');
    // 79,775.15 + 25 % × (583,780 − 450,903)
    expect(box.get('11')).toBe('112994.40');
    expect(box.get('16')).toBe('112994.40');
  });

  it('does not take the year’s own income tax for a cost: same boxes with it posted as without', async () => {
    const taxed = [...FEES_ONLY, account('5950', 'EXPENSE', 'INCOME_TAX_EXPENSE', 0, 112_994.4)];
    const box = boxes(await fileOf(dataset(taxed)));
    expect(box.get('1')).toBe('1000000.00');
    // The exención is lost by reporting costs, and the tax on the income is not one.
    expect(box.get('6')).toBe('416220.00');
    expect(box.get('11')).toBe('112994.40');
  });

  it('denies it to one who reports costs, and liquidates with the withholdings of Anexo A', async () => {
    const file = await fileOf(dataset(SHOP, [withholding('GOVERNMENT', 5_000), withholding('COMPANY', 8_783.55)]));
    const box = boxes(file);
    expect(box.get('1')).toBe('800000.00');
    expect(box.get('6')).toBe('0.00');
    expect(box.get('10')).toBe('800000.00');
    // 93,649.35 + 20 % × (800,000 − 624,329)
    expect(box.get('11')).toBe('128783.55');
    expect(box.get('13')).toBe('13783.55');
    expect(box.get('16')).toBe('115000.00');
    expect(box.get('17')).toBe('0.00');

    const annex = boxes(file, file.split('\r\n').indexOf('ANEXO A — II. RETENCIONES'));
    expect(annex.get('22')).toBe('5000.00');
    expect(annex.get('27')).toBe('8783.55');
    expect(annex.get('28')).toBe('13783.55');
    expect(file).toContain('pásalas a la 24 (honorarios)');

    // Anticipos: 128,783.55 − 13,783.55 = 115,000, split 50/30/20.
    expect(box.get('Junio')).toBe('57500.00');
    expect(box.get('Septiembre')).toBe('34500.00');
    expect(box.get('Diciembre')).toBe('23000.00');
  });

  it('leaves the capital gains out of the anticipos, and owes none up to RD$1,000', async () => {
    const box = boxes(await fileOf(dataset(FEES_ONLY), { gananciaInmuebles: '100,000' }));
    expect(box.get('10')).toBe('683780.00');
    expect(box.get('Base')).toBe('583780.00');

    const small: ReturnAccountRecord[] = [
      account('1101', 'ASSET', 'CURRENT_ASSET', 420_000),
      account('3201', 'EQUITY', 'RETAINED_EARNINGS', -420_000),
      account('4101', 'REVENUE', 'OPERATING_REVENUE', 0, -420_000),
    ];
    // 15 % of 3,780 = 567: below the threshold.
    const lean = boxes(await fileOf(dataset(small)));
    expect(lean.get('11')).toBe('567.00');
    expect(lean.get('Junio')).toBe('0.00');
  });

  it('caps the education expenses at 10 % of boxes 5 − 6 and 25 % of the exención', async () => {
    expect(boxes(await fileOf(dataset(FEES_ONLY), { gastosEducativos: '50000' })).get('7')).toBe('50000.00');
    const file = await fileOf(dataset(FEES_ONLY), { gastosEducativos: '70000' });
    // 10 % of (1,000,000 − 416,220) = 58,378, below 25 % of 416,220 = 104,055.
    expect(boxes(file).get('7')).toBe('58378.00');
    expect(file).toContain('superan el tope de la casilla 7');
  });

  it('refuses a company: the IR-1 is a persona física’s, filed under its cédula', async () => {
    const result = await incomeTaxIr1.build(dataset(FEES_ONLY, [], 2026, '131246753', 'company'), {});
    expect(result.refusal?.messageKey).toBe('returns.do.ir1_filer_not_individual');
  });

  it('knows a company by what it declared, not by how many digits its number has (L-8c)', async () => {
    // Eleven digits that pass the cédula's check, declared by a company: not a persona física.
    const company = await incomeTaxIr1.build(dataset(FEES_ONLY, [], 2026, CEDULA, 'company'), {});
    expect(company.refusal?.messageKey).toBe('returns.do.ir1_filer_not_individual');
    // A person whose number is not a valid cédula is refused too, naming the number.
    const person = await incomeTaxIr1.build(dataset(FEES_ONLY, [], 2026, '131246753'), {});
    expect(person.refusal).toEqual({ messageKey: 'returns.do.ir1_filer_not_individual', params: { taxId: '131246753' } });
  });

  it('refuses a fiscal year the IR-1 2018 template does not cover: from 2027 the scale is Ley 30-26’s', async () => {
    const result = await incomeTaxIr1.build(dataset(FEES_ONLY, [], 2027), {});
    expect(result.refusal).toEqual({ messageKey: 'returns.do.ir1_year_not_covered', params: { year: 2027 } });
  });

  it('refuses an amount that is not one', async () => {
    const result = await incomeTaxIr1.build(dataset(FEES_ONLY), { anticiposPagados: '-5' });
    expect(result.refusal?.messageKey).toBe('compliance.do.advance_amount_invalid');
  });
});
