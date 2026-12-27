/**
 * What a social-security filing needs from payroll, asked for without knowing who keeps it.
 *
 * A country's social-security authority is told two things about a period: what each worker was
 * paid and what each fund took from it (the Dominican autodeterminación, Mexico's SUA, Colombia's
 * PILA), and which workers joined, left or changed salary in it (the novedades). Both are payroll's
 * rows; the filing that declares them is its market's, and the module that builds returns may not
 * reach into payroll's tables — the question travels through this contract and is answered by the
 * module that owns the payslips.
 *
 * Plain data only: dates as `YYYY-MM-DD`, amounts as numbers in the run's currency.
 */
import type { EmployeeNoticeKind } from '@virtex/shared/types';
export interface PayrollFiscalQuery {
  readonly organizationId: string;
  /** First day of the period, inclusive. */
  readonly from: string;
  /** Last day of the period, inclusive. */
  readonly to: string;
  /** Four digits, and 1–12: a payroll period is a month, declared as such. */
  readonly year: number;
  readonly month: number;
  /**
   * How many payroll months the query spans, ending in `year`/`month`: twelve for an annual filing.
   * One when absent.
   */
  readonly months?: number;
}

/** One fund's share of one payslip, by the code the market's own catalogue gives the fund. */
export interface PayrollFiscalContribution {
  readonly code: string;
  readonly employeeAmount: number;
  readonly employerAmount: number;
  /** The base the fund's rate was applied to, where the source records it. */
  readonly appliedBase?: number;
}

/**
 * The worker's identity document, as the employee record holds it: the catalogue code (`CEDULA`,
 * `PASSPORT`…), its issuing country and the number. Decrypted for the filing that declares it and
 * for nothing else.
 */
export interface PayrollFiscalIdentity {
  readonly documentType: string | null;
  readonly documentCountry: string | null;
  readonly number: string;
}

/** Who the worker is, beyond the payslip's snapshot of their name: what an authority's file names. */
export interface PayrollFiscalWorker {
  readonly employeeId?: string;
  readonly identity?: PayrollFiscalIdentity | null;
  /** Given names and family names apart, as the employee record keeps them. */
  readonly givenNames?: string;
  readonly familyNames?: string;
  /** `YYYY-MM-DD`; null when not recorded or not ended. */
  readonly hiredOn?: string | null;
  readonly terminatedOn?: string | null;
}

/** One employee's payslip of the period, as a social-security filing reports it. */
export interface PayrollFiscalPayslip extends PayrollFiscalWorker {
  readonly employeeName: string;
  /** The identifier the country's social security assigned the worker, where it is recorded. */
  readonly socialSecurityNumber: string | null;
  /** The base the statutory contributions were computed on. */
  readonly contributoryBase: number;
  readonly contributions: readonly PayrollFiscalContribution[];
  /** What the payslip paid before deductions. */
  readonly grossEarnings: number;
  /** The base the income tax was computed on: earnings net of the contributions that reduce it. */
  readonly taxableBase: number;
  /** The income tax withheld on the payslip. */
  readonly incomeTax: number;
  /**
   * The earnings the income tax applies to, before the contributions that reduce its base: the
   * figure an authority's file calls the salary subject to income tax.
   */
  readonly taxableEarnings?: number;
  /**
   * A year-end bonus the payslip paid (the Dominican regalía pascual): a run of its own, outside
   * the contributory base and exempt from income tax up to the law's cap.
   */
  readonly yearEndBonus?: number;
}

/** Something the authority must be told about an employee in the period. */
export interface PayrollFiscalEvent extends PayrollFiscalWorker {
  readonly kind: EmployeeNoticeKind;
  readonly employeeName: string;
  readonly socialSecurityNumber: string | null;
  readonly effectiveDate: string;
  /** The salary the change sets, with its currency; null on a hire or a termination. */
  readonly salary: number | null;
  readonly currencyCode: string | null;
}

export interface PayrollFiscalRecordsSource {
  /** Stable identifier of the answering module. Never shown. */
  readonly sourceName: string;

  /**
   * The payslips of the period's APPROVED runs — what was actually paid, which is the only thing a
   * filing may declare. Empty when nothing of the period has been approved.
   */
  payslips(query: PayrollFiscalQuery): Promise<PayrollFiscalPayslip[]>;

  /** Hires, terminations and salary changes whose effective date falls in the period, in date order. */
  events(query: PayrollFiscalQuery): Promise<PayrollFiscalEvent[]>;
}
