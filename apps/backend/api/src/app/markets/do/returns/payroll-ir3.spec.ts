import type { ReturnDataset, ReturnPayslipRecord } from '../../contracts';
import { payrollIr3 } from './payroll-ir3';

/** The IR-3 reconciliation draft: what the approved payroll withheld, to compare with what the SUIR generates. */
describe('DGII IR-3 — conciliación de retenciones de asalariados', () => {
  const slip = (
    overrides: Partial<ReturnPayslipRecord> = {},
  ): ReturnPayslipRecord => ({
    employeeName: 'Ana Pérez',
    socialSecurityNumber: '123456789',
    contributoryBase: 100000,
    contributions: [],
    grossEarnings: 100000,
    taxableBase: 94030,
    incomeTax: 11000.25,
    ...overrides,
  });

  const dataset = (
    payslips: readonly ReturnPayslipRecord[],
  ): ReturnDataset => ({
    filer: {
      taxId: '131246753',
      legalName: 'Empresa SRL',
      country: 'DO',
      fiscalProfile: {},
    },
    period: { year: 2026, month: 9, from: '2026-09-01', to: '2026-09-30' },
    sales: async () => [],
    purchases: async () => [],
    foreignPurchases: async () => [],
    accounts: async () => [],
    journals: async () => [],
    payslips: async () => payslips,
    employeeEvents: async () => [],
    withholdingsSuffered: async () => [],
    generalTaxRate: async () => 0.18,
  });

  it('is a monthly, untracked draft that needs the payroll permission', () => {
    expect(payrollIr3.code).toBe('IR-3');
    expect(payrollIr3.periodicity).toBe('MONTHLY');
    expect(payrollIr3.tracked).toBe(false);
    expect(payrollIr3.permission).toBe('payroll:view');
    expect(
      payrollIr3.fileName({
        year: 2026,
        month: 9,
        from: '2026-09-01',
        to: '2026-09-30',
      }),
    ).toBe('IR-3_borrador_202609.txt');
  });

  it('totals and lists each employee', async () => {
    const result = await payrollIr3.build(
      dataset([
        slip(),
        slip({
          employeeName: 'Luis Gómez',
          socialSecurityNumber: null,
          grossEarnings: 30000,
          taxableBase: 28209,
          incomeTax: 0,
        }),
      ]),
      {},
    );
    if (!('file' in result)) throw new Error('refused');
    const lines = (result.file as string).split('\r\n');
    expect('records' in result && result.records).toBe(2);
    expect(lines[0]).toBe('BORRADOR IR-3 — RNC 131246753 — período 202609');
    expect(lines).toContain('—|Asalariados|2');
    expect(lines).toContain('—|Asalariados con ISR retenido|1');
    expect(lines).toContain('—|Total pagado (bruto)|130000.00');
    expect(lines).toContain(
      '—|Base gravada (después de AFP y SFS del empleado)|122239.00',
    );
    expect(lines).toContain('—|ISR retenido a asalariados|11000.25');
    expect(lines).toContain('123456789|Ana Pérez|100000.00|94030.00|11000.25');
    expect(lines).toContain('|Luis Gómez|30000.00|28209.00|0.00');
  });

  it('lists a worker paid in two runs of the month once, with both runs summed', async () => {
    const half = slip({ grossEarnings: 50000, taxableBase: 47015, incomeTax: 5500.12 });
    const result = await payrollIr3.build(dataset([half, half]), {});
    if (!('file' in result)) throw new Error('refused');
    const lines = (result.file as string).split('\r\n');
    expect(lines).toContain('—|Asalariados|1');
    expect(lines).toContain('123456789|Ana Pérez|100000.00|94030.00|11000.24');
    expect('records' in result && result.records).toBe(1);
  });

  it('refuses without an approved payroll', async () => {
    expect(await payrollIr3.build(dataset([]), {})).toEqual({
      refusal: { messageKey: 'returns.do.tss_requires_approved_run' },
    });
  });

  it('refuses a source that does not state the income tax withheld', async () => {
    expect(
      await payrollIr3.build(dataset([slip({ incomeTax: undefined })]), {}),
    ).toEqual({ refusal: { messageKey: 'returns.do.ir3_income_tax_unknown' } });
  });
});
