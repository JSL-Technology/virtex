import { accountServes } from '../../contracts/accounting/account-purposes';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, LessThanOrEqual, Repository } from 'typeorm';
import { EmploymentStatus, PayFrequency, PayrollRunStatus, PayrollRunType } from '@virtex/shared/types';
import { endOfMonthIso, monthBounds, monthsBetween, toIsoDate } from '../../common/dates';
import { roundAmount, sumAmounts } from '../../common/money';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../i18n/localized.exception';
import { Page, resolvePaging, toPage } from '../../common/pagination';
import { Employee } from '../../hcm/entities/employee.entity';
import { EmployeeCompensation } from '../../hcm/entities/employee-compensation.entity';
import { PayrollRun, PayrollRunWarning } from '../entities/payroll-run.entity';
import { Payslip } from '../entities/payslip.entity';
import { PayslipLine } from '../entities/payslip-line.entity';
import { PayrollConcept } from '../entities/payroll-concept.entity';
import { PayrollInput } from '../entities/payroll-input.entity';
import { computesPayroll, payrollEngineFor, marketFor } from '../../markets';
import { TenantCountryResolver } from '../../shared/tenancy/tenant-country.resolver';
import { PayrollParametersService } from './payroll-parameters.service';
import {
  ComputedPayslip,
  ConceptInput,
  EmployeeCalculationInput,
  PayrollCalculationService,
} from './payroll-calculation.service';
import { PayrollAccountingService } from './payroll-accounting.service';
import { SeveranceResult, SeveranceService } from './severance.service';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import {
  PAYROLL_RUN_APPROVED,
  PAYROLL_RUN_CALCULATED,
  PAYROLL_RUN_PAID,
  PayrollRunEvent,
} from '../../contracts/business-events/payroll-run.events';

export interface CreateRunInput {
  name?: string;
  countryCode?: string;
  periodYear: number;
  periodMonth: number;
  payDate?: string;
  runType?: PayrollRunType;
  correctsRunId?: string;
}

/**
 * The payroll run lifecycle — the module's transactional spine.
 *
 * ## The states, and why they are one-way
 *
 * A run is a DRAFT until it is calculated, CALCULATED until it is approved, APPROVED once it has
 * posted to the ledger, PAID once treasury has settled it. Only a DRAFT/CALCULATED run recalculates;
 * an APPROVED run has posted an accounting entry and fed a TSS filing, so it is **immutable** — a
 * mistake is corrected by an adjustment run that references it, never by rewriting it. This is the
 * same discipline the ledger imposes on a posted entry, and it is here for the same reason: payroll
 * feeds accounting.
 *
 * ## Segregation of duties
 *
 * Whoever calculates a run cannot be whoever approves it. Approval is where money is committed to the
 * books, so `approve` refuses when `approvedBy` would equal `calculatedBy` — the control the audit
 * requires, enforced in the service rather than hoped for in the UI.
 */
/** A payslip as its employee reads it: with the period and pay date of the run it belongs to. */
export type OwnPayslip = Omit<Payslip, 'run'> & {
  period: {
    year: number;
    month: number;
    start: string;
    end: string;
    payDate: string;
    runType: PayrollRunType;
    currencyCode: string;
  };
};

/** A variable input above this multiple of the monthly salary is flagged for the approver. */
const UNUSUAL_INPUT_MULTIPLE = 1;

@Injectable()
export class PayrollRunService {
  private readonly logger = new Logger(PayrollRunService.name);

  constructor(
    @InjectRepository(PayrollRun) private readonly runs: Repository<PayrollRun>,
    @InjectRepository(Payslip) private readonly payslips: Repository<Payslip>,
    @InjectRepository(Employee) private readonly employees: Repository<Employee>,
    @InjectRepository(EmployeeCompensation)
    private readonly compensations: Repository<EmployeeCompensation>,
    @InjectRepository(PayrollConcept)
    private readonly concepts: Repository<PayrollConcept>,
    @InjectRepository(PayrollInput)
    private readonly inputs: Repository<PayrollInput>,
    private readonly dataSource: DataSource,
    private readonly parameters: PayrollParametersService,
    private readonly calculation: PayrollCalculationService,
    private readonly tenantCountry: TenantCountryResolver,
    private readonly accounting: PayrollAccountingService,
    private readonly severance: SeveranceService,
    /** Who must act next is told (QA R3-M09). Optional for the suites that build this by hand. */
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** Published after the commit, so a rolled-back step is never announced. */
  private announce(event: string, run: PayrollRun, actorUserId: string): void {
    const payload: PayrollRunEvent = {
      organizationId: run.organizationId,
      runId: run.id,
      name: run.name,
      totalNet: Number(run.totalNet),
      currencyCode: run.currencyCode,
      calculatedBy: run.calculatedBy ?? null,
      approvedBy: run.approvedBy ?? null,
      actorUserId,
    };
    this.events?.emit(event, payload);
  }

  /**
   * A termination liquidation for an employee: preaviso, cesantía, vacaciones and regalía under the
   * Código de Trabajo, from the employee's hire date and the salary in force at the end date.
   */
  async previewSeverance(
    employeeId: string,
    organizationId: string,
    endDate: string,
    overrides: { monthlySalary?: number; ordinarySalaryEarnedThisYear?: number } = {},
  ): Promise<SeveranceResult> {
    const employee = await this.employees.findOne({ where: { id: employeeId, organizationId } });
    if (!employee) throw new NotFoundError('hcm.employee_not_found', { id: employeeId });
    if (!employee.hireDate) {
      throw new BadRequestError('payroll.employee_has_no_hire_date_cannot');
    }
    const end = toIsoDate(endDate);

    let monthlySalary = overrides.monthlySalary;
    if (monthlySalary == null) {
      const compensation = await this.compensationFor(
        this.dataSource.manager,
        employeeId,
        end,
        organizationId,
      );
      if (!compensation) {
        throw new BadRequestError('payroll.employee_has_no_compensation_force_cannot');
      }
      monthlySalary = this.toMonthly(compensation);
    }

    return this.severance.computeTermination({
      monthlySalary,
      hireDate: employee.hireDate,
      endDate: end,
      ordinarySalaryEarnedThisYear: overrides.ordinarySalaryEarnedThisYear,
    });
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────────

  async createDraft(input: CreateRunInput, organizationId: string): Promise<PayrollRun> {
    // `(input.countryCode ?? 'DO')` used to stand here. A run started without an explicit country
    // was therefore computed under Dominican contribution rates and the DGII income-tax scale
    // whoever the tenant was — not a fallback, a wrong answer that looks like a right one, and one
    // that only surfaces when somebody reconciles a Chilean payslip against Chilean law. The
    // tenant's own country is the only defensible default, and a tenant that has none is refused
    // rather than assigned one.
    //
    // And the tenant's country is the only one allowed (NOM-02): a Mexican tenant could start a
    // run with `countryCode: "DO"` and have it computed under TSS rates, the DGII scale and pesos
    // dominicanos. A company pays under the law of the country it is constituted in; employing in
    // another country is another legal entity, which here is another tenant.
    const tenantCountry = (await this.tenantCountry.resolve(organizationId)).toUpperCase();
    const country = (input.countryCode ?? tenantCountry).toUpperCase();
    if (country !== tenantCountry) {
      throw new BadRequestError('payroll.run_country_not_tenant_country', { p1: country, p2: tenantCountry });
    }
    if (!computesPayroll(country)) {
      throw new BadRequestError('payroll.payroll_jurisdiction_p1_not_supported', { p1: country });
    }
    if (input.periodMonth < 1 || input.periodMonth > 12) {
      throw new BadRequestError('payroll.period_month_invalid_p1', { p1: input.periodMonth });
    }

    const { from, to } = monthBounds(input.periodYear, input.periodMonth);
    const runType = input.runType ?? PayrollRunType.REGULAR;

    // At most one REGULAR and one CHRISTMAS_BONUS run per period; adjustments are allowed on top and
    // reference the original. A partial unique index enforces the same at the database, so this check
    // is the friendly error and the index is the guarantee against a concurrent double-create.
    if (runType === PayrollRunType.REGULAR || runType === PayrollRunType.CHRISTMAS_BONUS) {
      const existing = await this.runs.findOne({
        where: {
          organizationId,
          periodYear: input.periodYear,
          periodMonth: input.periodMonth,
          runType,
        },
      });
      if (existing && existing.status !== PayrollRunStatus.CANCELLED) {
        throw new ConflictError('payroll.run_already_exists_p1', {
          p1: `${runType} ${input.periodMonth}/${input.periodYear}`,
        });
      }
    }

    // An adjustment corrects a specific, already-approved run of the same period — validated here so
    // an adjustment can never dangle, cross a period, or claim to correct a run that never posted.
    if (runType === PayrollRunType.ADJUSTMENT) {
      await this.assertCorrectsAnApprovedRun(input, organizationId, country);
    }

    const run = this.runs.create({
      organizationId,
      name: input.name ?? this.defaultRunName(runType, input.periodMonth, input.periodYear),
      countryCode: country,
      periodYear: input.periodYear,
      periodMonth: input.periodMonth,
      periodStart: from,
      periodEnd: to,
      payDate: input.payDate ? toIsoDate(input.payDate) : endOfMonthIso(to),
      runType,
      correctsRunId: input.correctsRunId ?? null,
      status: PayrollRunStatus.DRAFT,
      // The currency the country's wages are paid and filed in, from its own market package.
      // `'DOP'` stood here: a Mexican run was stored in pesos dominicanos, and every amount on the
      // payslip, in the ledger and in the filing carried a currency nobody had chosen.
      currencyCode: payrollCurrency(country),
    });
    try {
      return await this.runs.save(run);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictError('payroll.run_already_exists_p1', {
          p1: `${runType} ${input.periodMonth}/${input.periodYear}`,
        });
      }
      throw error;
    }
  }

  private defaultRunName(runType: PayrollRunType, month: number, year: number): string {
    const period = `${String(month).padStart(2, '0')}/${year}`;
    if (runType === PayrollRunType.CHRISTMAS_BONUS) return `Regalía pascual ${year}`;
    if (runType === PayrollRunType.ADJUSTMENT) return `Ajuste de nómina ${period}`;
    return `Nómina ${period}`;
  }

  /** An adjustment must name a run that is APPROVED/PAID, same tenant, country and period. */
  private async assertCorrectsAnApprovedRun(
    input: CreateRunInput,
    organizationId: string,
    country: string,
  ): Promise<void> {
    if (!input.correctsRunId) {
      throw new BadRequestError('payroll.adjustment_run_must_reference_run_corrects');
    }
    const corrected = await this.runs.findOne({
      where: { id: input.correctsRunId, organizationId },
    });
    if (!corrected) {
      throw new NotFoundError('payroll.run_correct_id_not_found', { id: input.correctsRunId });
    }
    const committed =
      corrected.status === PayrollRunStatus.APPROVED || corrected.status === PayrollRunStatus.PAID;
    if (
      !committed ||
      corrected.periodYear !== input.periodYear ||
      corrected.periodMonth !== input.periodMonth ||
      corrected.countryCode !== country
    ) {
      throw new BadRequestError('payroll.adjustment_must_correct_approved_run_same');
    }
  }

  /**
   * Compute every active employee's payslip, snapshot the parameters, and mark the run CALCULATED.
   *
   * Re-runnable while DRAFT/CALCULATED: it clears prior payslips and recomputes, so a correction to
   * an employee's salary before approval is picked up. Refused once APPROVED.
   */
  async calculate(runId: string, organizationId: string, actorUserId: string): Promise<PayrollRun> {
    const run = await this.findRun(runId, organizationId);
    this.assertEditable(run);

    const strategy = payrollEngineFor(run.countryCode);
    if (!strategy) {
      throw new BadRequestError('payroll.payroll_jurisdiction_p1_not_supported', { p1: run.countryCode });
    }
    const params = await this.parameters.resolve(run.countryCode, run.periodEnd);

    // Concept catalogue and the run's variable inputs, loaded once and shared across employees.
    const conceptsByCode = new Map(
      (await this.concepts.find({ where: { organizationId, active: true } })).map((c) => [c.code, c]),
    );
    const inputsByEmployee = await this.loadInputsByEmployee(organizationId, runId);

    // For an adjustment, the payslips of the run being corrected — to diff against.
    const correctedByEmployee =
      run.runType === PayrollRunType.ADJUSTMENT && run.correctsRunId
        ? await this.loadCorrectedPayslips(organizationId, run.correctsRunId)
        : new Map<string, ComputedPayslip>();

    const calculated = await this.dataSource.transaction(async (em) => {
      // The run is locked and its state read again inside the transaction (audit 2026-11-07,
      // NOM-04): a calculation racing an approval rewrote the payslips of a run already approved,
      // and the ledger was posted from the previous ones. Whichever arrives second now waits, then
      // sees the other's outcome.
      await this.lockRun(em, runId, organizationId);
      const current = await em.findOne(PayrollRun, { where: { id: runId, organizationId } });
      if (!current) throw new NotFoundError('payroll.payroll_run_id_not_found', { id: runId });
      this.assertEditable(current);

      // Clear a previous calculation so a recompute is a replacement, not an accumulation.
      const priorSlips = await em.find(Payslip, { where: { organizationId, runId }, select: ['id'] });
      if (priorSlips.length > 0) {
        await em.delete(PayslipLine, { payslipId: In(priorSlips.map((s) => s.id)) });
        await em.delete(Payslip, { organizationId, runId });
      }

      const employees = await em.find(Employee, {
        where: {
          organizationId,
          employmentStatus: EmploymentStatus.ACTIVE,
          hireDate: LessThanOrEqual(run.periodEnd),
        },
      });

      const computed: ComputedPayslip[] = [];
      const warnings: PayrollRunWarning[] = [];
      for (const employee of employees) {
        // Terminated inside the period is still handled (prorated); terminated before it is skipped.
        if (employee.terminationDate && employee.terminationDate < run.periodStart) continue;

        const compensation = await this.compensationFor(em, employee.id, run.periodEnd, organizationId);
        if (!compensation) {
          this.logger.warn(
            `Empleado ${employee.id} sin compensación vigente en ${run.periodEnd}; se omite.`,
          );
          continue;
        }

        const calcInput = this.toCalculationInput(
          employee,
          compensation,
          this.buildConceptInputs(inputsByEmployee.get(employee.id) ?? [], conceptsByCode),
        );

        let slip: ComputedPayslip;
        if (run.runType === PayrollRunType.CHRISTMAS_BONUS) {
          slip = this.calculation.calculateChristmasBonus(
            calcInput,
            this.christmasBonusAmount(employee, compensation, run.periodYear, run.periodEnd),
            params,
            strategy,
          );
        } else {
          slip = this.calculation.calculate(
            calcInput,
            { countryCode: run.countryCode, periodStart: run.periodStart, periodEnd: run.periodEnd },
            params,
            strategy,
          );
          if (run.runType === PayrollRunType.ADJUSTMENT) {
            // Only the difference against the corrected run is booked and declared, so approving an
            // adjustment never re-posts the whole planilla.
            slip = this.calculation.diff(slip, correctedByEmployee.get(employee.id) ?? this.zeroSlip(slip));
            if (this.calculation.isZeroPayslip(slip)) continue;
          }
        }

        computed.push(slip);
        await this.persistPayslip(em, run, slip);
        warnings.push(...this.unusualInputs(slip, calcInput.monthlyBaseSalary, inputsByEmployee.get(employee.id) ?? []));
      }

      run.parameterSnapshot = params;
      run.calculationWarnings = warnings;
      run.totalGross = sumAmounts(computed.map((c) => c.grossEarnings));
      run.totalEmployeeDeductions = sumAmounts(computed.map((c) => c.totalEmployeeDeductions));
      run.totalEmployerContributions = sumAmounts(computed.map((c) => c.totalEmployerContributions));
      run.totalNet = sumAmounts(computed.map((c) => c.netPay));
      run.status = PayrollRunStatus.CALCULATED;
      run.calculatedBy = actorUserId;
      run.calculatedAt = new Date();

      const saved = await em.save(run);
      this.logger.log(`Corrida ${runId} calculada: ${computed.length} volantes.`);
      return saved;
    });
    this.announce(PAYROLL_RUN_CALCULATED, calculated, actorUserId);
    return calculated;
  }

  /**
   * Approve a calculated run: post the accounting entry and freeze it.
   *
   * The approver may not be the calculator. Posting is idempotent, so a retry after a partial
   * failure does not double the ledger.
   */
  async approve(
    runId: string,
    organizationId: string,
    actorUserId: string,
    options: { acknowledgeWarnings?: boolean } = {},
  ): Promise<PayrollRun> {
    const approved = await this.dataSource.transaction(async (em) => {
      await this.lockRun(em, runId, organizationId);
      const run = await em.findOne(PayrollRun, { where: { id: runId, organizationId } });
      if (!run) throw new NotFoundError('payroll.payroll_run_id_not_found', { id: runId });
      if (run.status !== PayrollRunStatus.CALCULATED) {
        throw new ConflictError('payroll.only_calculated_run_can_approved');
      }
      if (run.calculatedBy && run.calculatedBy === actorUserId) {
        throw new ForbiddenError('payroll.whoever_approves_payroll_cannot_whoever_calculated');
      }
      // An unusual variable input stops the approval until the approver says they saw it (NOM-05).
      if ((run.calculationWarnings ?? []).length > 0 && !options.acknowledgeWarnings) {
        throw new ConflictError('payroll.run_has_unusual_inputs', { count: run.calculationWarnings.length });
      }

      const payslips = await em.find(Payslip, { where: { organizationId, runId } });
      if (payslips.length === 0) {
        throw new BadRequestError('payroll.run_has_no_payslips_cannot_approved');
      }

      const entryId = await this.accounting.postRun(em, run, payslips, {
        actorUserId,
        systemReason: 'payroll-approval',
      });

      run.journalEntryId = entryId;
      run.status = PayrollRunStatus.APPROVED;
      run.approvedBy = actorUserId;
      run.approvedAt = new Date();
      return em.save(run);
    });
    this.announce(PAYROLL_RUN_APPROVED, approved, actorUserId);
    return approved;
  }

  /**
   * Settle an approved run: credit the bank, clear the net-wages payable.
   *
   * The payment posting is idempotent on `payroll-payment:{runId}` and is the treasury side of the
   * contract — money leaves only from an approved run, so "approved" and "paid" cannot drift.
   */
  async markPaid(
    runId: string,
    organizationId: string,
    actorUserId: string,
    source: { bankAccountId?: string; bankGlAccountId?: string; paymentDate?: string } | string = {},
  ): Promise<PayrollRun> {
    // A bare string is the ledger account id, as older callers pass it.
    const from: { bankAccountId?: string; bankGlAccountId?: string; paymentDate?: string } =
      typeof source === 'string' ? { bankGlAccountId: source } : source;
    if (!from.bankAccountId && !from.bankGlAccountId) {
      throw new BadRequestError('payroll.paying_payroll_requires_selecting_bank_account');
    }
    const paid = await this.dataSource.transaction(async (em) => {
      await this.lockRun(em, runId, organizationId);
      const run = await em.findOne(PayrollRun, { where: { id: runId, organizationId } });
      if (!run) throw new NotFoundError('payroll.payroll_run_id_not_found', { id: runId });
      if (run.status !== PayrollRunStatus.APPROVED) {
        throw new ConflictError('payroll.only_approved_run_can_paid');
      }
      const bankGlAccountId = await this.resolvePayingAccount(em, organizationId, from);

      // The cash actually leaves here: DR net-wages-payable / CR bank, idempotent on the run, so an
      // approved run and a paid run cannot drift and the payable approval created is cleared.
      const paymentDate = from.paymentDate?.slice(0, 10) ?? (await organizationToday(em, organizationId));
      const paymentEntryId = await this.accounting.postPayment(
        em,
        run,
        bankGlAccountId,
        run.totalNet,
        { actorUserId, systemReason: 'payroll-payment' },
        paymentDate,
      );

      run.paymentJournalEntryId = paymentEntryId;
      run.status = PayrollRunStatus.PAID;
      run.paidAt = new Date();
      return em.save(run);
    });
    this.announce(PAYROLL_RUN_PAID, paid, actorUserId);
    return paid;
  }

  /**
   * The ledger account the wages leave from, checked.
   *
   * Read with plain SQL on purpose: payroll does not depend on the treasury module, and the check
   * is a lookup, not a use of its behaviour. A bank account must be the tenant's, active and kept in
   * the books' currency (a payroll is computed in it); a ledger account id must be one a bank
   * account owns or the cash role — not any account the caller names.
   */
  private async resolvePayingAccount(
    em: EntityManager,
    organizationId: string,
    from: { bankAccountId?: string; bankGlAccountId?: string },
  ): Promise<string> {
    if (from.bankAccountId) {
      const rows: Array<{ gl_account_id: string; is_active: boolean; currency_code: string; base: string | null }> =
        await em.query(
          `SELECT b.gl_account_id, b.is_active, b.currency_code, s.base_currency AS base
             FROM bank_accounts b
             LEFT JOIN organization_settings s ON s.organization_id = b.organization_id
            WHERE b.id = $1 AND b.organization_id = $2`,
          [from.bankAccountId, organizationId],
        );
      const account = rows[0];
      if (!account) throw new BadRequestError('payroll.paying_bank_account_not_found');
      if (!account.is_active) throw new BadRequestError('payroll.paying_bank_account_inactive');
      if (account.base && account.currency_code !== account.base) {
        throw new BadRequestError('payroll.paying_bank_account_currency', {
          currency: account.currency_code,
          base: account.base,
        });
      }
      return account.gl_account_id;
    }
    const owned: Array<{ ok: boolean }> = await em.query(
      `SELECT EXISTS (
         SELECT 1 FROM bank_accounts b WHERE b.gl_account_id = $1 AND b.organization_id = $2 AND b.is_active
       ) OR EXISTS (
         SELECT 1 FROM accounts a WHERE a.id = $1 AND a.organization_id = $2 AND ${accountServes('a', 'money')}
       ) AS ok`,
      [from.bankGlAccountId, organizationId],
    );
    if (!owned[0]?.ok) throw new BadRequestError('payroll.paying_bank_account_not_found');
    return from.bankGlAccountId as string;
  }

  async cancel(runId: string, organizationId: string): Promise<PayrollRun> {
    // Under the run's lock, like every transition (NOM-04): a cancellation racing an approval
    // could otherwise cancel a run whose entry had just been posted.
    return this.dataSource.transaction(async (em) => {
      await this.lockRun(em, runId, organizationId);
      const run = await em.findOne(PayrollRun, { where: { id: runId, organizationId } });
      if (!run) throw new NotFoundError('payroll.payroll_run_id_not_found', { id: runId });
      if (run.status === PayrollRunStatus.APPROVED || run.status === PayrollRunStatus.PAID) {
        throw new ConflictError('payroll.approved_run_cannot_cancelled_use_adjustment');
      }
      run.status = PayrollRunStatus.CANCELLED;
      return em.save(run);
    });
  }

  // ── Reads ────────────────────────────────────────────────────────────────────

  async list(
    organizationId: string,
    query: { page?: number; pageSize?: number } = {},
  ): Promise<Page<PayrollRun>> {
    const paging = resolvePaging(query.page, query.pageSize);
    const [rows, total] = await this.runs.findAndCount({
      where: { organizationId },
      order: { periodYear: 'DESC', periodMonth: 'DESC', createdAt: 'DESC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findRun(runId: string, organizationId: string): Promise<PayrollRun> {
    const run = await this.runs.findOne({ where: { id: runId, organizationId } });
    if (!run) throw new NotFoundError('payroll.payroll_run_id_not_found', { id: runId });
    return run;
  }

  async payslipsOf(runId: string, organizationId: string): Promise<Payslip[]> {
    await this.findRun(runId, organizationId);
    return this.payslips.find({
      where: { organizationId, runId },
      relations: ['lines'],
      order: { employeeName: 'ASC' },
    });
  }

  /** An employee's own payslips — the data behind `PAYROLL_VIEW_OWN`. */
  async payslipsForEmployee(employeeId: string, organizationId: string): Promise<Payslip[]> {
    return this.payslips.find({
      where: { organizationId, employeeId },
      relations: ['lines'],
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * The payslips of the employee linked to a user account — scopes `PAYROLL_VIEW_OWN` to the caller.
   *
   * Only from runs that were approved: a draft or calculated run is still being worked on by
   * payroll, and its figures are not yet anyone's pay. Each one carries the period it pays —
   * the list showed the person's own name under «Período», because the payslip alone does not
   * know which month it is.
   */
  async payslipsForUser(userId: string, organizationId: string): Promise<OwnPayslip[]> {
    const employee = await this.employees.findOne({ where: { userId, organizationId } });
    if (!employee) return [];
    const slips = await this.payslips.find({
      where: {
        organizationId,
        employeeId: employee.id,
        run: { status: In([PayrollRunStatus.APPROVED, PayrollRunStatus.PAID]) },
      },
      relations: ['lines', 'run'],
      order: { run: { periodStart: 'DESC', payDate: 'DESC' } },
    });
    return slips.map(({ run, ...slip }) => ({
      ...slip,
      period: {
        year: run.periodYear,
        month: run.periodMonth,
        start: run.periodStart,
        end: run.periodEnd,
        payDate: run.payDate,
        runType: run.runType,
        currencyCode: run.currencyCode,
      },
    }));
  }

  // ── Internals ────────────────────────────────────────────────────────────────

  /** `SELECT … FOR UPDATE` on the run: every state change of a run is serialised on it (NOM-04). */
  private async lockRun(em: EntityManager, runId: string, organizationId: string): Promise<void> {
    await em.query(`SELECT "id" FROM "payroll_runs" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [runId, organizationId]);
  }

  /**
   * Variable inputs that pay more than the employee's whole monthly salary (NOM-05): legal, and
   * unusual enough that the approver must see them. A commission of 3,000,000 on a salary of 60,000
   * went through to the ledger with nobody told.
   */
  private unusualInputs(slip: ComputedPayslip, monthlyBaseSalary: number, inputs: PayrollInput[]): PayrollRunWarning[] {
    const fromInputs = new Set(inputs.map((input) => input.conceptCode));
    return slip.lines
      .filter((line) => fromInputs.has(line.conceptCode) && monthlyBaseSalary > 0 && line.amount > monthlyBaseSalary * UNUSUAL_INPUT_MULTIPLE)
      .map((line) => ({
        kind: 'INPUT_ABOVE_MONTHLY_SALARY' as const,
        employeeId: slip.employeeId,
        employeeName: slip.employeeName,
        conceptCode: line.conceptCode,
        amount: line.amount,
        monthlyBaseSalary,
      }));
  }

  private assertEditable(run: PayrollRun): void {
    if (run.status === PayrollRunStatus.APPROVED || run.status === PayrollRunStatus.PAID) {
      throw new ConflictError('payroll.run_approved_immutable_use_adjustment_run');
    }
    if (run.status === PayrollRunStatus.CANCELLED) {
      throw new ConflictError('payroll.run_cancelled_cannot_edited');
    }
  }

  private async compensationFor(
    em: EntityManager,
    employeeId: string,
    on: string,
    organizationId: string,
  ): Promise<EmployeeCompensation | null> {
    // Scoped by tenant as well as employee: an employee id is a uuid, but a payroll query is never
    // allowed to read a compensation row it did not stamp, so the tenant is on every clause.
    return em.findOne(EmployeeCompensation, {
      where: { organizationId, employeeId, effectiveFrom: LessThanOrEqual(on) },
      order: { effectiveFrom: 'DESC' },
    });
  }

  private toCalculationInput(
    employee: Employee,
    compensation: EmployeeCompensation,
    concepts: ConceptInput[],
  ): EmployeeCalculationInput {
    return {
      employeeId: employee.id,
      employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
      employeeIdentityMasked: this.maskIdentity(employee.identityDocument),
      // The TSS filing calls it the NSS; the employee record now calls it what every system calls
      // it. The Dominican name belongs to the Dominican report, which is this one.
      employeeSocialSecurityNumber: employee.socialSecurityNumber ?? null,
      hireDate: employee.hireDate ?? null,
      terminationDate: employee.terminationDate ?? null,
      monthlyBaseSalary: this.toMonthly(compensation),
      currencyCode: compensation.currencyCode,
      concepts,
    };
  }

  /** The run's inputs, grouped by employee, loaded once per calculation. */
  private async loadInputsByEmployee(
    organizationId: string,
    runId: string,
  ): Promise<Map<string, PayrollInput[]>> {
    const rows = await this.inputs.find({ where: { organizationId, runId } });
    const byEmployee = new Map<string, PayrollInput[]>();
    for (const row of rows) {
      const list = byEmployee.get(row.employeeId) ?? [];
      list.push(row);
      byEmployee.set(row.employeeId, list);
    }
    return byEmployee;
  }

  /** Turn this run's variable inputs into the engine's concept inputs, resolved against the catalogue. */
  private buildConceptInputs(
    inputs: PayrollInput[],
    conceptsByCode: Map<string, PayrollConcept>,
  ): ConceptInput[] {
    const built: ConceptInput[] = [];
    for (const input of inputs) {
      const concept = conceptsByCode.get(input.conceptCode);
      if (!concept) continue; // an input whose concept was deactivated is silently ignored
      built.push({
        code: concept.code,
        name: concept.name,
        type: concept.type,
        calculation: concept.calculation,
        taxable: concept.taxable,
        contributesToSocialSecurity: concept.contributesToSocialSecurity,
        amount: input.amount ?? undefined,
        rate: input.rate ?? concept.rate ?? undefined,
        quantity: input.quantity ?? undefined,
        sortOrder: concept.sortOrder,
      });
    }
    return built;
  }

  /** The approved run's payslips, keyed by employee, mapped into the engine's shape for diffing. */
  private async loadCorrectedPayslips(
    organizationId: string,
    correctsRunId: string,
  ): Promise<Map<string, ComputedPayslip>> {
    const slips = await this.payslips.find({ where: { organizationId, runId: correctsRunId } });
    return new Map(slips.map((s) => [s.employeeId, this.storedToComputed(s)]));
  }

  /** A stored payslip as the engine's {@link ComputedPayslip} — numeric fields only; lines are not diffed. */
  private storedToComputed(s: Payslip): ComputedPayslip {
    return {
      employeeId: s.employeeId,
      employeeName: s.employeeName,
      employeeIdentityMasked: s.employeeIdentityMasked,
      employeeSocialSecurityNumber: s.employeeSocialSecurityNumber,
      baseDays: s.baseDays,
      workedDays: s.workedDays,
      baseSalary: s.baseSalary,
      grossEarnings: s.grossEarnings,
      contributoryBase: s.contributoryBase,
      taxableBase: s.taxableBase,
      statutoryContributions: s.statutoryContributions ?? [],
      statutoryEmployeeContributions: s.statutoryEmployeeContributions,
      statutoryEmployerContributions: s.statutoryEmployerContributions,
      incomeTax: s.incomeTax,
      otherDeductions: s.otherDeductions,
      otherEmployerContributions: s.otherEmployerContributions,
      totalEmployeeDeductions: s.totalEmployeeDeductions,
      totalEmployerContributions: s.totalEmployerContributions,
      netPay: s.netPay,
      currencyCode: s.currencyCode,
      lines: [],
    };
  }

  /** A zero baseline for an employee who was absent from the corrected run (a new hire). */
  private zeroSlip(shape: ComputedPayslip): ComputedPayslip {
    return {
      ...shape,
      grossEarnings: 0,
      contributoryBase: 0,
      taxableBase: 0,
      statutoryContributions: [],
      statutoryEmployeeContributions: 0,
      statutoryEmployerContributions: 0,
      incomeTax: 0,
      otherDeductions: 0,
      otherEmployerContributions: 0,
      totalEmployeeDeductions: 0,
      totalEmployerContributions: 0,
      netPay: 0,
    };
  }

  /**
   * The regalía pascual base: one twelfth of the ordinary salary earned in the calendar year.
   *
   * Approximated from the monthly salary and the months worked in the year up to the period — the
   * standard estimate when a full earnings history is not summed. Confirm against actual annual
   * ordinary earnings where those differ (variable pay, mid-year raises).
   */
  private christmasBonusAmount(
    employee: Employee,
    compensation: EmployeeCompensation,
    periodYear: number,
    periodEnd: string,
  ): number {
    const yearStart = `${periodYear}-01-01`;
    const start = employee.hireDate && employee.hireDate > yearStart ? employee.hireDate : yearStart;
    const monthsWorked = Math.max(0, Math.min(12, monthsBetween(start, periodEnd) + 1));
    return roundAmount((this.toMonthly(compensation) * monthsWorked) / 12);
  }

  /**
   * Normalise a base salary to a monthly figure.
   *
   * A run is a calendar month because the statutory contributions, the income tax and their filings are monthly, so a weekly or
   * biweekly *quoted* salary is converted to its monthly equivalent (52 or 26 pay periods a year over
   * 12 months) rather than run on its own cadence. The frequency describes how the amount is stated,
   * not a separate run schedule.
   */
  private toMonthly(compensation: EmployeeCompensation): number {
    switch (compensation.payFrequency) {
      case PayFrequency.WEEKLY:
        return roundAmount((compensation.baseSalary * 52) / 12);
      case PayFrequency.BIWEEKLY:
        return roundAmount((compensation.baseSalary * 26) / 12);
      case PayFrequency.MONTHLY:
      default:
        return compensation.baseSalary;
    }
  }

  private maskIdentity(identity: string | null): string | null {
    if (!identity) return null;
    const clean = identity.replace(/\s/g, '');
    if (clean.length <= 4) return '*'.repeat(clean.length);
    return `${'*'.repeat(clean.length - 4)}${clean.slice(-4)}`;
  }

  private async persistPayslip(
    em: EntityManager,
    run: PayrollRun,
    slip: ComputedPayslip,
  ): Promise<void> {
    const payslip = em.create(Payslip, {
      organizationId: run.organizationId,
      runId: run.id,
      employeeId: slip.employeeId,
      employeeName: slip.employeeName,
      employeeIdentityMasked: slip.employeeIdentityMasked,
      employeeSocialSecurityNumber: slip.employeeSocialSecurityNumber,
      baseDays: slip.baseDays,
      workedDays: slip.workedDays,
      baseSalary: slip.baseSalary,
      grossEarnings: slip.grossEarnings,
      contributoryBase: slip.contributoryBase,
      taxableBase: slip.taxableBase,
      statutoryContributions: slip.statutoryContributions ?? [],
      statutoryEmployeeContributions: slip.statutoryEmployeeContributions,
      statutoryEmployerContributions: slip.statutoryEmployerContributions,
      incomeTax: slip.incomeTax,
      otherDeductions: slip.otherDeductions,
      otherEmployerContributions: slip.otherEmployerContributions,
      totalEmployeeDeductions: slip.totalEmployeeDeductions,
      totalEmployerContributions: slip.totalEmployerContributions,
      netPay: slip.netPay,
      currencyCode: slip.currencyCode,
    });
    const savedSlip = await em.save(payslip);

    const lines = slip.lines.map((line) =>
      em.create(PayslipLine, {
        organizationId: run.organizationId,
        payslipId: savedSlip.id,
        conceptCode: line.conceptCode,
        conceptName: line.conceptName,
        kind: line.kind,
        amount: line.amount,
        employerPortion: line.employerPortion,
        base: line.base,
        rate: line.rate,
        sortOrder: line.sortOrder,
      }),
    );
    await em.save(lines);
  }
}

/**
 * The currency a country's payroll is paid and filed in: its market's own.
 *
 * A market whose payroll the product does not compute never reaches this — the run is refused when
 * it is created — and one it does compute has a package, so there is no currency to invent here.
 */
function payrollCurrency(countryCode: string): string {
  const currency = marketFor(countryCode).profile?.currency;
  if (!currency) {
    throw new BadRequestError('payroll.payroll_jurisdiction_p1_not_supported', { p1: countryCode });
  }
  return currency;
}
