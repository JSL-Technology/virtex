import { Audited } from '../../audit/audited.decorator';
import { Entity, Column, Index, OneToMany, ManyToOne, JoinColumn, Check } from 'typeorm';
import { BaseEntity } from '../../common/entities/base.entity';
import { numericTransformerNotNull } from '../../common/database/numeric.transformer';
import { Payslip } from './payslip.entity';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';

/**
 * The lifecycle of a run. It only moves forward.
 *
 * DRAFT is the only editable state. CALCULATED has payslips and totals but has posted nothing.
 * APPROVED has posted the accounting entry and is immutable. PAID has settled through treasury.
 * CANCELLED is a DRAFT/CALCULATED abandoned before it posted. There is no "edit an APPROVED run":
 * a mistake found after approval is fixed by an adjustment run (`correctsRunId`), never by rewriting
 * history — the same rule the ledger enforces on a posted entry.
 */
export enum PayrollRunStatus {
  DRAFT = 'DRAFT',
  CALCULATED = 'CALCULATED',
  APPROVED = 'APPROVED',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
}

/** The kind of run. An adjustment corrects an already-approved run for the same period. */
export enum PayrollRunType {
  REGULAR = 'REGULAR',
  /** A 13th-month (regalía pascual) run. */
  CHRISTMAS_BONUS = 'CHRISTMAS_BONUS',
  /** A complementary/adjustment run that corrects a prior approved run. */
  ADJUSTMENT = 'ADJUSTMENT',
}

/**
 * A payroll run for one period — the immutable document the module produces.
 *
 * ## Immutability and the parameter snapshot
 *
 * Two invariants meet here. First, a processed run does not change: once APPROVED it has posted to
 * the ledger and fed a TSS filing, so it is corrected by an adjustment run, not by an UPDATE.
 * Second, it must reproduce forever: `parameterSnapshot` freezes the exact AFP/SFS/SRL/INFOTEP rates,
 * caps, minimum wage and ISR scale used, so reprinting a two-year-old payslip yields the same
 * numbers even after the law changed and even if a parameter row were later corrected. The run
 * reads the versioned parameters once, at calculation, and then trusts its own snapshot.
 *
 * `journalEntryId` links the posted accounting entry; the posting is idempotent on `payroll:{id}`.
 */
/** Something the calculation of a run found unusual (NOM-05). */
export interface PayrollRunWarning {
  kind: 'INPUT_ABOVE_MONTHLY_SALARY';
  employeeId: string;
  employeeName: string;
  conceptCode: string;
  amount: number;
  monthlyBaseSalary: number;
}

@Audited()

@Check('CHK_payroll_runs_currency_code', `"currency_code" ~ '^[A-Z]{3}$'`)
@Entity('payroll_runs')
@Index('IDX_payroll_run_org_period', ['organizationId', 'periodYear', 'periodMonth', 'runType'])
/*
 * At most one live REGULAR or CHRISTMAS_BONUS run per period.
 *
 * A partial unique index, and the guarantee that stops a second payroll being calculated for a
 * month that already has one — a cancelled run is excluded so the period can be re-run after a
 * mistake. It was created by `1789003200000-PayrollModuleHardening.ts` and never declared here, so
 * `check:schema-drift` proposed dropping it on every run; a build that "fixed" that drift would
 * have removed the constraint.
 */
@Index(
  'UQ_payroll_run_period_type_active',
  ['organizationId', 'periodYear', 'periodMonth', 'runType'],
  { unique: true, where: `"status" <> 'CANCELLED' AND "run_type" IN ('REGULAR', 'CHRISTMAS_BONUS')` },
)
export class PayrollRun extends BaseEntity {
  @Column({ name: 'name' })
  name: string;

  // No `default: 'DO'`. A run's country is set from its input or resolved from the tenant in
  // `PayrollRunService`, never a constant — a `DEFAULT 'DO'` computed a Costa Rican payroll under
  // Dominican rules for a run started without an explicit country (A-08). The DB default is dropped
  // in `1789005600000-DropPayrollRunCountryDefault`.
  @Column({ name: 'country_code', length: 2 })
  countryCode: string;

  @Column({ name: 'period_year', type: 'int' })
  periodYear: number;

  @Column({ name: 'period_month', type: 'int' })
  periodMonth: number;

  /** First and last day the run covers, so a mid-month hire/termination can be prorated exactly. */
  @Column({ name: 'period_start', type: 'date' })
  periodStart: string;

  @Column({ name: 'period_end', type: 'date' })
  periodEnd: string;

  @Column({ name: 'pay_date', type: 'date' })
  payDate: string;

  @Column({ name: 'run_type', type: 'enum', enum: PayrollRunType, default: PayrollRunType.REGULAR })
  runType: PayrollRunType;

  @Column({ name: 'status', type: 'enum', enum: PayrollRunStatus, default: PayrollRunStatus.DRAFT })
  status: PayrollRunStatus;

  /** Frozen copy of the statutory parameters used, so the run reproduces regardless of later change. */
  /**
   * What the calculation found unusual (NOM-05), for the approver to see before money moves:
   * today, a variable input paying more than the employee's monthly salary. Approving a run that
   * has any takes an explicit acknowledgement.
   */
  @Column({ name: 'calculation_warnings', type: 'jsonb', default: [] })
  calculationWarnings: PayrollRunWarning[];

  @Column({ name: 'parameter_snapshot', type: 'jsonb', nullable: true })
  parameterSnapshot: unknown | null;

  // ── Totals, in the run currency (cents precision) ────────────────────────────

  @Column({ name: 'total_gross', type: 'numeric', precision: 16, scale: 2, default: 0, transformer: numericTransformerNotNull })
  totalGross: number;

  @Column({ name: 'total_employee_deductions', type: 'numeric', precision: 16, scale: 2, default: 0, transformer: numericTransformerNotNull })
  totalEmployeeDeductions: number;

  @Column({ name: 'total_net', type: 'numeric', precision: 16, scale: 2, default: 0, transformer: numericTransformerNotNull })
  totalNet: number;

  @Column({ name: 'total_employer_contributions', type: 'numeric', precision: 16, scale: 2, default: 0, transformer: numericTransformerNotNull })
  totalEmployerContributions: number;

  // Stated by every writer, never assumed (migration DocumentCurrencyWithoutDefault).
  @Column({ name: 'currency_code', length: 3 })
  currencyCode: string;

  // ── Links and audit of the lifecycle ─────────────────────────────────────────

  /** The run this one corrects, when `runType` is ADJUSTMENT. */
  @Column({ name: 'corrects_run_id', type: 'uuid', nullable: true })
  correctsRunId: string | null;

  @ManyToOne(() => PayrollRun, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'corrects_run_id', foreignKeyConstraintName: 'FK_payroll_run_corrects' })
  correctsRun: PayrollRun | null;

  @Column({ name: 'journal_entry_id', type: 'uuid', nullable: true })
  journalEntryId: string | null;

  /** The bank-disbursement entry posted when the run is paid; idempotent on `payroll-payment:{id}`. */
  @Column({ name: 'payment_journal_entry_id', type: 'uuid', nullable: true })
  paymentJournalEntryId: string | null;

  @Column({ name: 'calculated_by', type: 'uuid', nullable: true })
  calculatedBy: string | null;

  @Column({ name: 'calculated_at', type: 'timestamptz', nullable: true })
  calculatedAt: Date | null;

  /** Who approved it — never the same person who calculated it (segregation of duties). */
  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy: string | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @OneToMany(() => Payslip, (p) => p.run)
  payslips: Payslip[];

  // Tenant-owned: deleting the tenant deletes this row (see TenantOwned).
  @TenantOwned('FK_payroll_runs_organization')
  organization?: TenantRef;
}
