/** What a payroll, its concepts and the people paid by it can be. */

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
export type PayrollRunStatusValue = `${PayrollRunStatus}`;

/** The kind of run. An adjustment corrects an already-approved run for the same period. */
export enum PayrollRunType {
  REGULAR = 'REGULAR',
  /** A 13th-month (regalía pascual) run. */
  CHRISTMAS_BONUS = 'CHRISTMAS_BONUS',
  /** A complementary/adjustment run that corrects a prior approved run. */
  ADJUSTMENT = 'ADJUSTMENT',
}
export type PayrollRunTypeValue = `${PayrollRunType}`;

/** What a line represents on the payslip and how it moves the totals. */
export enum PayslipLineKind {
  EARNING = 'EARNING',
  EMPLOYEE_DEDUCTION = 'EMPLOYEE_DEDUCTION',
  EMPLOYER_CONTRIBUTION = 'EMPLOYER_CONTRIBUTION',
  /** Shown for transparency but not summed into net (e.g. the taxable base, the TSS base). */
  INFORMATIONAL = 'INFORMATIONAL',
}
export type PayslipLineKindValue = `${PayslipLineKind}`;

/** Which side of the payslip a concept lands on. */
export enum ConceptType {
  /** Adds to gross pay (base salary, overtime, commission, bonus). */
  EARNING = 'EARNING',
  /** Withheld from the employee (loan repayment, advance, voluntary savings). */
  DEDUCTION = 'DEDUCTION',
  /** Borne by the employer, not withheld from the employee (statutory employer shares, benefits). */
  EMPLOYER_CONTRIBUTION = 'EMPLOYER_CONTRIBUTION',
}
export type ConceptTypeValue = `${ConceptType}`;

/** How a concept's amount is arrived at. */
export enum ConceptCalculation {
  /** A fixed amount entered on the run input. */
  FIXED = 'FIXED',
  /** A percentage of the concept's base. */
  PERCENTAGE = 'PERCENTAGE',
  /**
   * Hours × the ordinary hourly wage × the concept's premium multiplier (`rate`): overtime at 1.35 /
   * 2.0, the +0.15 night premium. The hours come from the per-run input; the hourly wage is derived
   * server-side from the monthly salary and the legal work-hours-per-month, so the client never sends
   * a computed amount.
   */
  HOURLY = 'HOURLY',
  /**
   * Computed by the jurisdiction engine, not by this row (AFP/SFS/ISR). The row exists so the
   * concept has a stable code, a name, and an account to post to; the number comes from the strategy.
   */
  STATUTORY = 'STATUTORY',
}
export type ConceptCalculationValue = `${ConceptCalculation}`;

/**
 * Which liability a contribution is owed under, in the ledger.
 *
 * A country has as many funds as its law creates (four in DO, five in MX, six in CO); the ledger
 * has three payroll liabilities beside the net wage and the income tax, one per KIND of fund. The
 * strategy says which kind each of its contributions is, so the posting never names an
 * institution (audit 2026-11-07, JUR-01).
 */
export const CONTRIBUTION_BUCKETS = ['PENSION', 'HEALTH', 'OTHER'] as const;
export type ContributionBucket = (typeof CONTRIBUTION_BUCKETS)[number];

/** What a rate is applied to. */
export enum ContributionBase {
  /** The salary, bounded by multiples of the minimum contributory wage (DO: AFP, SFS, SRL). */
  SALARY_CAPPED = 'SALARY_CAPPED',
  /** The whole payroll, uncapped (DO: INFOTEP's employer levy). */
  PAYROLL_UNCAPPED = 'PAYROLL_UNCAPPED',
}
export type ContributionBaseValue = `${ContributionBase}`;

/** What a company payroll parameter is. */
export const PAYROLL_PARAMETER_KINDS = [
  'CONTRIBUTION',
  'TABLE',
  'AMOUNT',
] as const;
export type PayrollParameterKind = (typeof PAYROLL_PARAMETER_KINDS)[number];

/** Where a figure came from: the market's published default, or the company itself. */
export const PAYROLL_PARAMETER_SOURCES = ['STATUTORY_DEFAULT', 'COMPANY'] as const;
export type PayrollParameterSource = (typeof PAYROLL_PARAMETER_SOURCES)[number];

/** The named scalars payroll needs, versioned like every other parameter. */
export enum StatutoryReferenceKey {
  /** Minimum contributory wage — the unit the AFP/SFS/SRL caps are multiples of. */
  MIN_WAGE_COTIZABLE = 'MIN_WAGE_COTIZABLE',
  /** ISR annual exempt amount, kept explicit for reporting even though it is the first bracket. */
  ISR_ANNUAL_EXEMPT = 'ISR_ANNUAL_EXEMPT',
  /**
   * Employee INFOTEP levy on the year-end bonus (regalía), as a fraction (0.005 = 0.5 %). Versioned
   * here rather than hardcoded in the christmas-bonus path. Its `value` is the rate; `currencyCode`
   * is ignored for this key.
   */
  BONUS_EMPLOYEE_LEVY_RATE = 'BONUS_EMPLOYEE_LEVY_RATE',
}
export type StatutoryReferenceKeyValue = `${StatutoryReferenceKey}`;

/** What an employee's record keeps for the statutory returns, each in its own column. */
export const STATUTORY_COLUMNS = ['socialSecurityNumber', 'pensionFundCode', 'healthFundCode'] as const;
export type StatutoryColumn = (typeof STATUTORY_COLUMNS)[number];

/** How often the base salary is paid. The statutory bases are monthly, so others are normalised. */
export enum PayFrequency {
  MONTHLY = 'MONTHLY',
  BIWEEKLY = 'BIWEEKLY',
  WEEKLY = 'WEEKLY',
}
export type PayFrequencyValue = `${PayFrequency}`;

/** How the employment ended, or that it has not. Drives whether payroll picks the person up. */
export enum EmploymentStatus {
  ACTIVE = 'ACTIVE',
  /** On the books but not paid this period — unpaid leave, suspension. */
  SUSPENDED = 'SUSPENDED',
  /** Left the company. Kept for history (payslips, TSS filings) but never in a new run. */
  TERMINATED = 'TERMINATED',
}
export type EmploymentStatusValue = `${EmploymentStatus}`;

/** The contract a person works under. Affects severance and some contributions. */
export enum ContractType {
  INDEFINITE = 'INDEFINITE',
  FIXED_TERM = 'FIXED_TERM',
  OCCASIONAL = 'OCCASIONAL',
}
export type ContractTypeValue = `${ContractType}`;

/** What the authority must be told of an employee: they came in, they left, or their salary changed. */
export const EMPLOYEE_NOTICE_KINDS = ['HIRE', 'TERMINATION', 'SALARY_CHANGE'] as const;
export type EmployeeNoticeKind = (typeof EMPLOYEE_NOTICE_KINDS)[number];
