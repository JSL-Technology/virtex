import type { ReturnAccountRecord, ReturnDataset, ReturnWithholdingSuffered } from '../../contracts';
import { booksOf, incomeTaxIr2 } from './income-tax-ir2';

describe('DGII IR-2 — borrador de la declaración anual de sociedades', () => {
  const FILER = '131246753';

  const account = (
    code: string,
    type: ReturnAccountRecord['type'],
    category: ReturnAccountRecord['category'],
    closingBalance: number,
    resultMovement = 0,
    overrides: Partial<ReturnAccountRecord> = {},
  ): ReturnAccountRecord => ({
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
    ...overrides,
  });

  // A year already closed: the result accounts are at zero and the profit (400,000) sits in
  // retained earnings, but the movement without the close still says what was earned and spent.
  const CLOSED_YEAR: ReturnAccountRecord[] = [
    account('1101', 'ASSET', 'CURRENT_ASSET', 1_500_000),
    account('1201', 'ASSET', 'NON_CURRENT_ASSET', 700_000),
    account('1299', 'ASSET', 'NON_CURRENT_ASSET', -200_000),
    account('2101', 'LIABILITY', 'CURRENT_LIABILITY', -600_000),
    account('3101', 'EQUITY', 'OWNERS_EQUITY', -1_000_000),
    account('3201', 'EQUITY', 'RETAINED_EARNINGS', -400_000),
    account('4101', 'REVENUE', 'OPERATING_REVENUE', 0, -2_000_000),
    account('5101', 'EXPENSE', 'COST_OF_GOODS_SOLD', 0, 1_200_000),
    account('6101', 'EXPENSE', 'OPERATING_EXPENSE', 0, 400_000),
    // A heading that totals its children: never counted.
    account('4', 'REVENUE', 'OPERATING_REVENUE', 0, -2_000_000, { postable: false }),
  ];

  const stateWithholding: ReturnWithholdingSuffered = {
    payerTaxId: '401007551',
    payerTaxIdType: 'RNC',
    payerTaxIdCountry: 'DO',
    payerName: 'Ministerio de Prueba',
    payerType: 'GOVERNMENT',
    fiscalNumber: 'E450000000001',
    issueDate: '2026-02-20',
    withheldOn: '2026-03-15',
    incomeTaxWithheld: 5_000,
    taxWithheld: 0,
    method: 'TRANSFER',
    reference: null,
    bankName: null,
  };

  const dataset = (
    accounts: readonly ReturnAccountRecord[],
    withholdings: readonly ReturnWithholdingSuffered[] = [],
    year = 2026,
  ): ReturnDataset => ({
    filer: { taxId: FILER, legalName: 'Empresa SRL', country: 'DO', taxpayerKind: 'company', fiscalProfile: {} },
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

  const boxes = (file: string): Map<string, string> =>
    new Map(
      file
        .split('\r\n')
        .map((line) => line.split('|'))
        .filter((cells) => cells.length >= 3)
        .map((cells) => [cells[0], cells[2]]),
    );

  it('is annual, by the fiscal-year closings the DGII accepts, and untracked', () => {
    expect(incomeTaxIr2.code).toBe('IR-2');
    expect(incomeTaxIr2.periodicity).toBe('ANNUAL');
    expect(incomeTaxIr2.closingMonths).toEqual([3, 6, 9, 12]);
    expect(incomeTaxIr2.tracked).toBe(false);
  });

  it('reads the year’s result without the closing entries and the balance sheet at the close', () => {
    const books = booksOf(CLOSED_YEAR.filter((row) => row.postable !== false));
    expect(books.revenue).toBe(2_000_000);
    expect(books.result).toBe(400_000);
    expect(books.assets).toBe(2_000_000);
    expect(books.liabilities).toBe(600_000);
    expect(books.equity).toBe(1_400_000);
    expect(books.unclosedResult).toBe(0);
    expect(books.byCategory.get('NON_CURRENT_ASSET')).toBe(500_000);
    expect(books.byCategory.get('OPERATING_REVENUE')).toBe(2_000_000);
    expect(books.byCategory.get('COST_OF_GOODS_SOLD')).toBe(1_200_000);
  });

  it('determines and liquidates the boxes with the stated adjustments and the State’s withholdings', async () => {
    const result = await incomeTaxIr2.build(dataset(CLOSED_YEAR, [stateWithholding]), {
      ajustesPositivos: '50,000.00',
      ajustesNegativos: '10000',
      perdidasCompensables: '40000',
      anticiposPagados: '60000',
    });
    if (!('file' in result)) throw new Error('refused');
    const box = boxes(result.file as string);

    expect(box.get('A')).toBe('2000000.00');
    expect(box.get('1.0')).toBe('400000.00');
    expect(box.get('6.0')).toBe('40000.00');
    expect(box.get('7.0')).toBe('440000.00');
    expect(box.get('9.0')).toBe('400000.00');
    expect(box.get('11.0')).toBe('400000.00');
    // 27 %: below RD$1,000 million of income.
    expect(box.get('12.0')).toBe('108000.00');
    expect(box.get('14.0')).toBe('5000.00');
    expect(box.get('23.0')).toBe('43000.00');
    expect(box.get('24.0')).toBe('0.00');
    // Activo: 1 % of 2,000,000 = 20,000, fully credited by the ISR liquidated.
    expect(box.get('Activo 39.0')).toBe('20000.00');
    expect(box.get('Activo 41.0')).toBe('0.00');
    expect(result.file).not.toContain('El balance no cuadra');
  });

  it('applies 30 % from RD$1,000 million of income in 2026–2028, and 27 % again in 2029', async () => {
    const big = [
      account('1101', 'ASSET', 'CURRENT_ASSET', 100_000_000),
      account('3201', 'EQUITY', 'RETAINED_EARNINGS', -100_000_000),
      account('4101', 'REVENUE', 'OPERATING_REVENUE', 0, -1_000_000_000),
      account('6101', 'EXPENSE', 'OPERATING_EXPENSE', 0, 900_000_000),
    ];
    const in2027 = await incomeTaxIr2.build(dataset(big, [], 2027), {});
    const in2029 = await incomeTaxIr2.build(dataset(big, [], 2029), {});
    if (!('file' in in2027) || !('file' in in2029)) throw new Error('refused');
    expect(boxes(in2027.file as string).get('12.0')).toBe('30000000.00');
    expect(boxes(in2029.file as string).get('12.0')).toBe('27000000.00');
  });

  it('caps the losses at the income they offset, and exempts the agricultural sector from the asset tax', async () => {
    const result = await incomeTaxIr2.build(dataset(CLOSED_YEAR), {
      perdidasCompensables: '900000',
      agropecuario: 'SI',
    });
    if (!('file' in result)) throw new Error('refused');
    const box = boxes(result.file as string);
    expect(box.get('8.0')).toBe('400000.00');
    expect(box.get('11.0')).toBe('0.00');
    expect(box.get('12.0')).toBe('0.00');
    expect(box.get('Activo 39.0')).toBe('0.00');
    expect(result.file).toContain('superan la renta de la casilla 7.0');
  });

  /**
   * The year's tax is posted before the return is filed: Dr income tax 108,000, Cr payable 108,000.
   * It is no deductible expense (CT art. 288 literal d), so the return must liquidate the same tax it
   * liquidated without that entry — not 27 % of a result the tax itself had already lowered.
   */
  describe('with the income tax of the year already posted', () => {
    const TAXED_YEAR = (category: ReturnAccountRecord['category'], name: string): ReturnAccountRecord[] => [
      ...CLOSED_YEAR.filter((row) => row.code !== '3201'),
      account('3201', 'EQUITY', 'RETAINED_EARNINGS', -292_000),
      account('2150', 'LIABILITY', 'CURRENT_LIABILITY', -108_000),
      account('5950', 'EXPENSE', category, 0, 108_000, { name }),
    ];

    it('starts from the result before it', async () => {
      const result = await incomeTaxIr2.build(dataset(TAXED_YEAR('INCOME_TAX_EXPENSE', 'Impuesto sobre la Renta')), {});
      if (!('file' in result)) throw new Error('refused');
      const file = result.file as string;

      expect(boxes(file).get('1.0')).toBe('400000.00');
      expect(boxes(file).get('12.0')).toBe('108000.00');
      expect(file).toContain('B — Impuesto sobre la renta del ejercicio (no resta en la casilla 1.0)|108000.00');
      expect(file).not.toContain('Por su nombre');
      expect(file).not.toContain('El balance no cuadra');
    });

    it('names the account that holds it under another category, and says what to change', async () => {
      const result = await incomeTaxIr2.build(dataset(TAXED_YEAR('NON_OPERATING_EXPENSE', 'Gasto de ISR')), {});
      if (!('file' in result)) throw new Error('refused');

      expect(boxes(result.file as string).get('1.0')).toBe('292000.00');
      expect(result.file).toContain('5950 Gasto de ISR. Cámbiales la categoría a «Impuesto sobre la renta»');
    });
  });

  describe('the inventory method behind the cost of sales (CT art. 303)', () => {
    it('says the stock is valued at the average, and that UEPS needs an authorisation to be left', async () => {
      const result = await incomeTaxIr2.build(dataset(CLOSED_YEAR), {});
      expect(result.file).toContain('valoradas al costo promedio ponderado');
      expect(result.file).toContain('El Código Tributario (art. 303) pide el método UEPS, salvo que la DGII autorice otro');
      expect(result.file).toContain('casillas 34 a 39 del Anexo D');
    });

    it('says nothing to a company with no cost of sales', async () => {
      const services = CLOSED_YEAR.map((row) =>
        row.category === 'COST_OF_GOODS_SOLD' ? { ...row, category: 'OPERATING_EXPENSE' as const } : row,
      );
      const result = await incomeTaxIr2.build(dataset(services), {});
      expect(result.file).toBeDefined();
      expect(result.file).not.toContain('UEPS');
    });
  });

  it('warns when the balance sheet does not balance, and refuses what it cannot draft', async () => {
    const unbalanced = await incomeTaxIr2.build(
      dataset([...CLOSED_YEAR, account('1102', 'ASSET', 'CURRENT_ASSET', 1_000)]),
      {},
    );
    if (!('file' in unbalanced)) throw new Error('refused');
    expect(unbalanced.file).toContain('El balance no cuadra por 1000.00');

    await expect(incomeTaxIr2.build(dataset(CLOSED_YEAR), { anticiposPagados: '-5' })).resolves.toEqual({
      refusal: { messageKey: 'compliance.do.advance_amount_invalid', params: { option: { messageKey: 'returns.do.option.ir2_advances_paid' } } },
    });
    await expect(
      incomeTaxIr2.build(dataset(CLOSED_YEAR.map((row) => ({ ...row, type: undefined }))), {}),
    ).resolves.toEqual({ refusal: { messageKey: 'returns.do.ir2_chart_unclassified' } });
    await expect(
      incomeTaxIr2.build(dataset([account('1101', 'ASSET', 'CURRENT_ASSET', 0)]), {}),
    ).resolves.toEqual({ refusal: { messageKey: 'returns.do.ir2_no_books' } });
    await expect(
      incomeTaxIr2.build({ ...dataset(CLOSED_YEAR), filer: { taxId: '123', legalName: 'X', country: 'DO', taxpayerKind: 'company', fiscalProfile: {} } }, {}),
    ).resolves.toEqual({ refusal: { messageKey: 'returns.do.ir2_filer_invalid', params: { taxId: '123' } } });
  });

  it('is a company\'s, by what the company declared it is, not by how many digits its number has (L-8c)', async () => {
    // A valid cédula, declared by a person: the IR-2 is not theirs.
    const person = { taxId: '00100000017', legalName: 'Persona', country: 'DO', taxpayerKind: 'individual' as const, fiscalProfile: {} };
    await expect(incomeTaxIr2.build({ ...dataset(CLOSED_YEAR), filer: person }, {})).resolves.toEqual({
      refusal: { messageKey: 'returns.do.ir2_filer_invalid', params: { taxId: '00100000017' } },
    });
    // The same number declared by a company is no RNC either.
    await expect(incomeTaxIr2.build({ ...dataset(CLOSED_YEAR), filer: { ...person, taxpayerKind: 'company' } }, {})).resolves.toEqual({
      refusal: { messageKey: 'returns.do.ir2_filer_invalid', params: { taxId: '00100000017' } },
    });
  });
});
