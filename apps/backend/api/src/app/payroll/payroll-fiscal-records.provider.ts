import { Injectable, OnModuleInit } from '@nestjs/common';
import { Between, In, Repository } from 'typeorm';
import {
  PayrollFiscalEvent,
  PayrollFiscalPayslip,
  PayrollFiscalQuery,
  PayrollFiscalRecordsSource,
  PayrollFiscalWorker,
} from '../contracts/fiscal-records/payroll-fiscal-records.contract';
import { PayrollFiscalRecordsRegistry } from '../contracts/fiscal-records/payroll-fiscal-records.registry';
import { Employee } from '../hcm/entities/employee.entity';
import { EmployeeCompensation } from '../hcm/entities/employee-compensation.entity';
import { PayrollRun, PayrollRunStatus, PayrollRunType } from './entities/payroll-run.entity';
import { Payslip } from './entities/payslip.entity';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';
import { PayslipLineKind } from './entities/payslip-line.entity';
import { PayrollConcept } from './entities/payroll-concept.entity';
import { roundAmount } from '../common/money';

/** Only what was approved is declared: a run still being calculated is not what anybody was paid. */
const DECLARABLE = [PayrollRunStatus.APPROVED, PayrollRunStatus.PAID];

/**
 * What payroll tells a social-security filing: the period's approved payslips with each fund's
 * share, and the hires, terminations and salary changes of the period.
 *
 * See `PayrollFiscalRecordsSource`. The Dominican autodeterminación used to be a service of this
 * module with its own HTTP routes, so a filing lived in payroll and knew the names of four funds;
 * the filing is now its market's (`markets/do/returns/`) and this answers the question it asks.
 */
@Injectable()
export class PayrollFiscalRecordsProvider implements PayrollFiscalRecordsSource, OnModuleInit {
  readonly sourceName = 'payroll';

  constructor(
    @InjectTenantRepository(PayrollRun) private readonly runs: Repository<PayrollRun>,
    @InjectTenantRepository(Payslip) private readonly payslipRepository: Repository<Payslip>,
    @InjectTenantRepository(Employee) private readonly employees: Repository<Employee>,
    @InjectTenantRepository(EmployeeCompensation)
    private readonly compensations: Repository<EmployeeCompensation>,
    @InjectTenantRepository(PayrollConcept) private readonly concepts: Repository<PayrollConcept>,
    private readonly registry: PayrollFiscalRecordsRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /**
   * The payslips of every approved run of the period.
   *
   * Derived from the payslips themselves — the same rows the ledger was posted from and the
   * employee was paid from — so what is declared cannot disagree with what was paid. An adjustment
   * run approved in the period is part of it, because it is part of what was paid.
   */
  async payslips(query: PayrollFiscalQuery): Promise<PayrollFiscalPayslip[]> {
    const runs = await this.runs.find({
      // One condition per payroll month of the span: a run belongs to the month it pays.
      where: payrollMonths(query).map(({ year, month }) => ({
        organizationId: query.organizationId,
        periodYear: year,
        periodMonth: month,
        status: In(DECLARABLE),
      })),
      select: ['id', 'runType'],
    });
    if (!runs.length) return [];
    const bonusRuns = new Set(runs.filter((run) => run.runType === PayrollRunType.CHRISTMAS_BONUS).map((run) => run.id));

    const slips = await this.payslipRepository.find({
      where: { organizationId: query.organizationId, runId: In(runs.map((run) => run.id)) },
      relations: ['lines'],
      order: { employeeName: 'ASC' },
    });
    // Whether each earning is subject to income tax is the concept's, not the line's: the line keeps
    // the code it was calculated under. A code with no concept row is the base salary or a strategy
    // line, which is taxable unless the strategy made it a bonus run.
    const exempt = new Set(
      (await this.concepts.find({ where: { organizationId: query.organizationId }, select: ['code', 'taxable'] }))
        .filter((concept) => concept.taxable === false)
        .map((concept) => concept.code),
    );
    const workers = await this.workersOf(query.organizationId, slips.map((slip) => slip.employeeId));

    return slips.map((slip) => {
      const bonus = bonusRuns.has(slip.runId);
      const earnings = (slip.lines ?? []).filter((line) => line.kind === PayslipLineKind.EARNING);
      const taxableEarnings = bonus
        ? 0
        : round2(earnings.filter((line) => !exempt.has(line.conceptCode)).reduce((sum, line) => sum + Number(line.amount ?? 0), 0));
      return {
        ...workers.get(slip.employeeId),
        employeeId: slip.employeeId,
        employeeName: slip.employeeName,
        socialSecurityNumber: slip.employeeSocialSecurityNumber ?? null,
        contributoryBase: Number(slip.contributoryBase ?? 0),
        contributions: (slip.statutoryContributions ?? []).map((contribution) => ({
          code: contribution.code,
          employeeAmount: Number(contribution.employeeAmount ?? 0),
          employerAmount: Number(contribution.employerAmount ?? 0),
          appliedBase: Number(contribution.appliedBase ?? 0),
        })),
        grossEarnings: Number(slip.grossEarnings ?? 0),
        taxableBase: Number(slip.taxableBase ?? 0),
        incomeTax: Number(slip.incomeTax ?? 0),
        taxableEarnings,
        yearEndBonus: bonus ? Number(slip.grossEarnings ?? 0) : 0,
      };
    });
  }

  /**
   * Who each paid employee is, for a file that names them by document: the identity is decrypted
   * here, for the filing, and travels no further. A soft-deleted employee was still paid in the
   * period and is still declared.
   */
  private async workersOf(organizationId: string, employeeIds: readonly string[]): Promise<Map<string, PayrollFiscalWorker>> {
    const ids = [...new Set(employeeIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const employees = await this.employees.find({ where: { organizationId, id: In(ids) }, withDeleted: true });
    return new Map(employees.map((employee) => [employee.id, workerOf(employee)]));
  }

  /**
   * Who joined, left or changed salary in the period.
   *
   * Mid-period is the norm, not an edge: the proration in the calculation and these events are the
   * two halves of handling it correctly.
   */
  async events(query: PayrollFiscalQuery): Promise<PayrollFiscalEvent[]> {
    const { organizationId, from, to } = query;
    const [hired, terminated, salaryChanges] = await Promise.all([
      this.employees.find({ where: { organizationId, hireDate: Between(from, to) } }),
      this.employees.find({ where: { organizationId, terminationDate: Between(from, to) } }),
      this.compensations.find({
        where: { organizationId, effectiveFrom: Between(from, to) },
        relations: ['employee'],
      }),
    ]);

    const events: PayrollFiscalEvent[] = [
      ...hired.map((employee) => event('HIRE', employee, employee.hireDate)),
      ...terminated.map((employee) => event('TERMINATION', employee, employee.terminationDate as string)),
      ...salaryChanges
        // The very first compensation row of a new hire is the hire, not a change.
        .filter((row) => !row.employee || row.effectiveFrom !== row.employee.hireDate)
        .map((row) => ({
          ...(row.employee ? workerOf(row.employee) : { employeeId: row.employeeId }),
          kind: 'SALARY_CHANGE' as const,
          employeeName: row.employee ? fullName(row.employee) : row.employeeId,
          socialSecurityNumber: row.employee?.socialSecurityNumber ?? null,
          effectiveDate: row.effectiveFrom,
          salary: Number(row.baseSalary ?? 0),
          currencyCode: row.currencyCode ?? null,
        })),
    ];

    return events.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  }
}

function event(kind: 'HIRE' | 'TERMINATION', employee: Employee, effectiveDate: string): PayrollFiscalEvent {
  return {
    ...workerOf(employee),
    kind,
    employeeName: fullName(employee),
    socialSecurityNumber: employee.socialSecurityNumber ?? null,
    effectiveDate,
    salary: null,
    currencyCode: null,
  };
}

/** The worker as a filing names them: document, names apart, and when they joined and left. */
function workerOf(employee: Employee): PayrollFiscalWorker {
  const number = (employee.identityDocument ?? '').trim();
  return {
    employeeId: employee.id,
    identity: number
      ? { documentType: employee.identityDocumentTypeCode ?? null, documentCountry: employee.identityDocumentCountry ?? null, number }
      : null,
    givenNames: (employee.firstName ?? '').trim(),
    familyNames: (employee.lastName ?? '').trim(),
    hiredOn: employee.hireDate ?? null,
    terminatedOn: employee.terminationDate ?? null,
  };
}

function round2(value: number): number {
  return roundAmount(value);
}

function fullName(employee: Pick<Employee, 'firstName' | 'lastName'>): string {
  return `${employee.firstName} ${employee.lastName}`.trim();
}

/** The payroll months a query spans, ending in its own: one, or twelve for an annual filing. */
export function payrollMonths(query: PayrollFiscalQuery): Array<{ year: number; month: number }> {
  const span = Math.max(1, Math.min(query.months ?? 1, 24));
  return Array.from({ length: span }, (_, back) => {
    const index = query.year * 12 + (query.month - 1) - (span - 1 - back);
    return { year: Math.floor(index / 12), month: (index % 12) + 1 };
  });
}
