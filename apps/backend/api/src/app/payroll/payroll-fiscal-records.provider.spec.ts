import { PayrollFiscalRecordsProvider } from './payroll-fiscal-records.provider';
import { PayrollRunStatus, PayrollRunType } from './entities/payroll-run.entity';
import { PayslipLineKind } from './entities/payslip-line.entity';

/**
 * What payroll tells a social-security filing: the figures the TSS's files need beyond the
 * payslip's totals — the earnings subject to income tax, the regalía apart, and who the worker is.
 */
describe('Payroll fiscal records', () => {
  const query = { organizationId: 'org-1', from: '2026-12-01', to: '2026-12-31', year: 2026, month: 12 };

  const providerWith = (parts: { runs: unknown[]; slips: unknown[]; concepts?: unknown[]; employees?: unknown[] }) =>
    new PayrollFiscalRecordsProvider(
      { find: jest.fn(async () => parts.runs) } as never,
      { find: jest.fn(async () => parts.slips) } as never,
      { find: jest.fn(async () => parts.employees ?? []) } as never,
      { find: jest.fn(async () => []) } as never,
      { find: jest.fn(async () => parts.concepts ?? []) } as never,
      { register: jest.fn() } as never,
    );

  const slip = (overrides: Record<string, unknown>) => ({
    employeeId: 'emp-1',
    employeeName: 'Ana Pérez',
    employeeSocialSecurityNumber: '12345678901',
    contributoryBase: 50_000,
    grossEarnings: 52_000,
    taxableBase: 47_000,
    incomeTax: 1_000,
    statutoryContributions: [{ code: 'INFOTEP', bucket: 'OTHER', appliedBase: 50_000, employeeRate: 0, employerRate: 0.01, employeeAmount: 0, employerAmount: 500 }],
    lines: [
      { conceptCode: 'BASE', kind: PayslipLineKind.EARNING, amount: 50_000 },
      { conceptCode: 'VIATICO', kind: PayslipLineKind.EARNING, amount: 2_000 },
      { conceptCode: 'AFP', kind: PayslipLineKind.EMPLOYEE_DEDUCTION, amount: 1_435 },
    ],
    ...overrides,
  });

  it('sums the earnings subject to income tax from the lines, leaving out the concepts that are not', async () => {
    const provider = providerWith({
      runs: [{ id: 'run-1', runType: PayrollRunType.REGULAR, status: PayrollRunStatus.APPROVED }],
      slips: [slip({ runId: 'run-1' })],
      concepts: [{ code: 'VIATICO', taxable: false }],
    });
    const [record] = await provider.payslips(query);
    expect(record.taxableEarnings).toBe(50_000);
    expect(record.yearEndBonus).toBe(0);
    expect(record.contributions[0].appliedBase).toBe(50_000);
  });

  it('reports the regalía’s run as a year-end bonus, with no taxable earnings', async () => {
    const provider = providerWith({
      runs: [{ id: 'run-13', runType: PayrollRunType.CHRISTMAS_BONUS, status: PayrollRunStatus.APPROVED }],
      slips: [slip({ runId: 'run-13', contributoryBase: 0, grossEarnings: 50_000, lines: [{ conceptCode: 'REGALIA', kind: PayslipLineKind.EARNING, amount: 50_000 }] })],
    });
    const [record] = await provider.payslips(query);
    expect(record.yearEndBonus).toBe(50_000);
    expect(record.taxableEarnings).toBe(0);
  });

  it('names the worker by their document, names apart, and when they joined and left', async () => {
    const provider = providerWith({
      runs: [{ id: 'run-1', runType: PayrollRunType.REGULAR, status: PayrollRunStatus.APPROVED }],
      slips: [slip({ runId: 'run-1' })],
      employees: [
        {
          id: 'emp-1',
          firstName: ' Ana ',
          lastName: 'Pérez Gómez',
          identityDocument: '00100000017',
          identityDocumentTypeCode: 'CEDULA',
          identityDocumentCountry: 'DO',
          hireDate: '2026-12-10',
          terminationDate: null,
        },
      ],
    });
    const [record] = await provider.payslips(query);
    expect(record).toMatchObject({
      employeeId: 'emp-1',
      identity: { documentType: 'CEDULA', documentCountry: 'DO', number: '00100000017' },
      givenNames: 'Ana',
      familyNames: 'Pérez Gómez',
      hiredOn: '2026-12-10',
      terminatedOn: null,
    });
  });

  it('declares nothing when no run of the period was approved', async () => {
    const provider = providerWith({ runs: [], slips: [slip({ runId: 'run-1' })] });
    expect(await provider.payslips(query)).toEqual([]);
  });
});
