import { FormatService } from '@virtex/shared/ui-i18n';
import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import { StepUpShown, authorizing } from '../../../core/services/step-up-actions';

export type PayrollRunStatus = 'DRAFT' | 'CALCULATED' | 'APPROVED' | 'PAID' | 'CANCELLED';
export type PayrollRunType = 'REGULAR' | 'CHRISTMAS_BONUS' | 'ADJUSTMENT';
export type ConceptType = 'EARNING' | 'DEDUCTION' | 'EMPLOYER_CONTRIBUTION';
export type ConceptCalculation = 'FIXED' | 'PERCENTAGE' | 'HOURLY' | 'STATUTORY';
export type PayslipLineKind = ConceptType;

export interface PayrollRun {
  id: string;
  name: string;
  countryCode: string;
  periodYear: number;
  periodMonth: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  runType: PayrollRunType;
  status: PayrollRunStatus;
  totalGross: number;
  totalEmployeeDeductions: number;
  totalNet: number;
  totalEmployerContributions: number;
  currencyCode: string;
  correctsRunId: string | null;
  journalEntryId: string | null;
  paymentJournalEntryId: string | null;
  calculatedAt: string | null;
  /** Who calculated the run: they may not approve it (segregation of duties). */
  calculatedBy?: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  /** What the calculation found unusual; approving with any takes an explicit yes (NOM-05). */
  calculationWarnings?: Array<{
    kind: 'INPUT_ABOVE_MONTHLY_SALARY';
    employeeId: string;
    employeeName: string;
    conceptCode: string;
    amount: number;
    monthlyBaseSalary: number;
  }>;
}

export interface PayslipLine {
  id: string;
  conceptCode: string;
  conceptName: string;
  kind: PayslipLineKind;
  amount: number;
  employerPortion: number | null;
  base: number | null;
  rate: number | null;
  sortOrder: number;
}

export interface Payslip {
  id: string;
  runId: string;
  employeeId: string;
  employeeName: string;
  employeeIdentityMasked: string | null;
  employeeSocialSecurityNumber: string | null;
  baseDays: number;
  workedDays: number;
  baseSalary: number;
  grossEarnings: number;
  contributoryBase: number;
  taxableBase: number;
  /** Every statutory contribution, by the country's catalogue code. */
  statutoryContributions: PayslipContribution[];
  statutoryEmployeeContributions: number;
  statutoryEmployerContributions: number;
  incomeTax: number;
  otherDeductions: number;
  otherEmployerContributions: number;
  totalEmployeeDeductions: number;
  totalEmployerContributions: number;
  netPay: number;
  lines?: PayslipLine[];
  /** Present on the employee's own payslips (`GET /payroll/me/payslips`): the run it belongs to. */
  period?: PayslipPeriod;
}

export interface PayslipPeriod {
  year: number;
  month: number;
  start: string;
  end: string;
  payDate: string;
  runType: string;
  currencyCode: string;
}

export interface PayrollConcept {
  id: string;
  code: string;
  name: string;
  type: ConceptType;
  calculation: ConceptCalculation;
  rate: number | null;
  taxable: boolean;
  contributesToSocialSecurity: boolean;
  accountId: string | null;
  sortOrder: number;
  active: boolean;
  isSystem: boolean;
}

export interface PayrollInput {
  id?: string;
  employeeId: string;
  conceptCode: string;
  amount?: number | null;
  quantity?: number | null;
  rate?: number | null;
  note?: string | null;
}

/** One statutory contribution on a payslip. */
export interface PayslipContribution {
  code: string;
  bucket: 'PENSION' | 'HEALTH' | 'OTHER';
  appliedBase: number;
  employeeRate: number;
  employerRate: number;
  employeeAmount: number;
  employerAmount: number;
}

/**
 * A contribution the tenant country's law levies, from its payroll strategy. The parameters screen
 * offers these, not a fixed list of Dominican funds (audit 2026-11-07, JUR-01).
 */
export interface ContributionConcept {
  code: string;
  labelKey: string;
  bucket: 'PENSION' | 'HEALTH' | 'OTHER';
}
/** What a rate is applied to: a capped salary, or the whole uncapped payroll. */
export type ContributionBase = 'SALARY_CAPPED' | 'PAYROLL_UNCAPPED';
export type StatutoryReferenceKey =
  | 'MIN_WAGE_COTIZABLE'
  | 'ISR_ANNUAL_EXEMPT'
  | 'BONUS_EMPLOYEE_LEVY_RATE';

/**
 * One social-security rate, in force over a date range.
 *
 * Versioned rather than constant: a rate is a fact about a *moment*. A payroll recomputed after a
 * rate change must still produce what it produced at the time.
 */
/** One bracket of a withholding table a company enters; annual amounts, the rate as a fraction. */
export interface WithholdingBracket {
  over: number;
  upTo: number | null;
  rate: number;
  baseAmount: number;
}

export type CompanyParameterKind = 'CONTRIBUTION' | 'TABLE' | 'AMOUNT';

/**
 * A payroll figure the COMPANY keeps (`/payroll/company-parameters`), in any market: the US FICA,
 * Medicare and FUTA defaults, its state's withholding table, anything it adds. Dated like every
 * statutory figure: a new value is recorded from the date it takes effect.
 */
export interface CompanyPayrollParameter {
  id: string;
  countryCode: string;
  code: string;
  name: string;
  kind: CompanyParameterKind;
  /** The state it belongs to (`TX`); '' for a national one. */
  jurisdiction: string;
  employeeRate: number | null;
  employerRate: number | null;
  wageBase: number | null;
  threshold: number | null;
  creditRate: number | null;
  amount: number | null;
  brackets: WithholdingBracket[] | null;
  currencyCode: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  source: 'STATUTORY_DEFAULT' | 'COMPANY';
  legalBasis: string | null;
  /** Seeded without figures: the company has to enter them. */
  requiresInput: boolean;
  active: boolean;
}

export type CompanyPayrollParameterInput = Pick<CompanyPayrollParameter, 'code' | 'name' | 'kind' | 'effectiveFrom'> &
  Partial<
    Pick<
      CompanyPayrollParameter,
      'jurisdiction' | 'employeeRate' | 'employerRate' | 'wageBase' | 'threshold' | 'creditRate' | 'amount' | 'brackets' | 'legalBasis'
    >
  >;

export interface StatutoryContribution {
  id?: string;
  countryCode: string;
  code: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  /** Fractions, not percentages: 0.0287, never 2.87. */
  employeeRate: number;
  employerRate: number;
  base: ContributionBase;
  capMinWageMultiplier: number | null;
  floorMinWageMultiplier: number | null;
}

export interface StatutoryReference {
  id?: string;
  countryCode: string;
  key: StatutoryReferenceKey;
  effectiveFrom: string;
  effectiveTo: string | null;
  value: number;
  currencyCode: string;
}

export interface IncomeTaxBracket {
  id?: string;
  countryCode: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  lowerAnnual: number;
  upperAnnual: number | null;
  rate: number;
  accumulatedTax: number;
}

/**
 * What a termination would cost, under the Dominican Código de Trabajo.
 *
 * Preaviso (Art. 76), auxilio de cesantía (Art. 80), vacaciones (Art. 177) and the proportional
 * regalía, from a daily wage of monthly ÷ 23.83.
 */
export interface SeverancePreview {
  monthsOfService: number;
  completedYears: number;
  dailySalary: number;
  preavisoDays: number;
  preavisoAmount: number;
  cesantiaDays: number;
  cesantiaAmount: number;
  vacationDays: number;
  vacationAmount: number;
  regaliaAmount: number;
  total: number;
}

export interface PayrollPage<T> {
  rows: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

/**
 * Payroll HTTP client — canonical location is `features/payroll/data/`.
 * `core/api/payroll.service.ts` re-exports everything here for backward compatibility.
 */
@Injectable({ providedIn: 'root' })
export class PayrollService {
  private readonly http = inject(HttpClient);
  private readonly format = inject(FormatService);
  private readonly apiUrl = `${environment.apiUrl}/payroll`;

  // ── Runs ───────────────────────────────────────────────────────────────────

  listRuns(page = 1, pageSize = 50): Observable<PayrollPage<PayrollRun>> {
    return this.http.get<PayrollPage<PayrollRun>>(`${this.apiUrl}/runs`, {
      params: new HttpParams().set('page', page).set('pageSize', pageSize),
    });
  }

  getRun(id: string): Observable<PayrollRun> {
    return this.http.get<PayrollRun>(`${this.apiUrl}/runs/${id}`);
  }

  createRun(body: {
    name?: string;
    periodYear: number;
    periodMonth: number;
    payDate?: string;
    runType?: PayrollRunType;
    correctsRunId?: string;
  }): Observable<PayrollRun> {
    return this.http.post<PayrollRun>(`${this.apiUrl}/runs`, body);
  }

  calculate(id: string): Observable<PayrollRun> {
    return this.http.post<PayrollRun>(`${this.apiUrl}/runs/${id}/calculate`, {});
  }

  /** Posts the accounting entry. From here the run is immutable: a mistake takes an adjustment run. */
  approve(id: string, shown: StepUpShown<'approve_payroll'>, consent: Consent<'approve_payroll'>, acknowledgeWarnings = false): Observable<PayrollRun> {
    return this.http.post<PayrollRun>(`${this.apiUrl}/runs/${id}/approve`, acknowledgeWarnings ? { acknowledgeWarnings: true } : {}, authorizing('approve_payroll', shown));
  }

  /** Pay an approved run from a treasury bank account (preferred) or its ledger account. */
  pay(
    id: string,
    from: { bankAccountId?: string; bankGlAccountId?: string },
    shown: StepUpShown<'pay_payroll'>,
  ): Observable<PayrollRun> {
    return this.http.post<PayrollRun>(`${this.apiUrl}/runs/${id}/pay`, from, authorizing('pay_payroll', shown));
  }

  cancel(id: string, consent: Consent<'cancel_payroll'>): Observable<PayrollRun> {
    return this.http.post<PayrollRun>(`${this.apiUrl}/runs/${id}/cancel`, {});
  }

  // ── Variable inputs ────────────────────────────────────────────────────────

  listInputs(runId: string, period: string): Observable<PayrollInput[]> {
    return this.http.get<PayrollInput[]>(`${this.apiUrl}/runs/${runId}/inputs`, authorizing('view_payroll_inputs', { period }));
  }

  /** A bulk replace: the whole set is submitted before calculating. */
  replaceInputs(runId: string, items: PayrollInput[], period: string): Observable<PayrollInput[]> {
    return this.http.put<PayrollInput[]>(`${this.apiUrl}/runs/${runId}/inputs`, { items }, authorizing('edit_payroll_inputs', { period }));
  }

  // ── Payslips ───────────────────────────────────────────────────────────────

  payslips(runId: string, period: string): Observable<Payslip[]> {
    return this.http.get<Payslip[]>(`${this.apiUrl}/runs/${runId}/payslips`, authorizing('view_payslips', { period }));
  }

  /** The signed-in person's own payslips, which needs only `payroll:view_own`. */
  myPayslips(): Observable<Payslip[]> {
    return this.http.get<Payslip[]>(`${this.apiUrl}/me/payslips`);
  }

  // ── Concepts ───────────────────────────────────────────────────────────────

  listConcepts(includeInactive = false): Observable<PayrollConcept[]> {
    return this.http.get<PayrollConcept[]>(`${this.apiUrl}/concepts`, {
      params: new HttpParams().set('includeInactive', String(includeInactive)),
    });
  }

  createConcept(body: Partial<PayrollConcept>): Observable<PayrollConcept> {
    return this.http.post<PayrollConcept>(`${this.apiUrl}/concepts`, body);
  }

  updateConcept(id: string, body: Partial<PayrollConcept>): Observable<PayrollConcept> {
    return this.http.patch<PayrollConcept>(`${this.apiUrl}/concepts/${id}`, body);
  }

  removeConcept(id: string, consent: Consent<'delete_payroll_concept'>): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/concepts/${id}`);
  }

  // ── Statutory parameters ───────────────────────────────────────────────────

  listContributionConcepts(country: string): Observable<ContributionConcept[]> {
    return this.http.get<ContributionConcept[]>(`${this.apiUrl}/parameters/contribution-concepts`, {
      params: new HttpParams().set('country', country),
    });
  }

  listContributions(country: string): Observable<StatutoryContribution[]> {
    return this.http.get<StatutoryContribution[]>(`${this.apiUrl}/parameters/contributions`, {
      params: new HttpParams().set('country', country),
    });
  }

  listReferences(country: string): Observable<StatutoryReference[]> {
    return this.http.get<StatutoryReference[]>(`${this.apiUrl}/parameters/references`, {
      params: new HttpParams().set('country', country),
    });
  }

  listBrackets(country: string): Observable<IncomeTaxBracket[]> {
    return this.http.get<IncomeTaxBracket[]>(`${this.apiUrl}/parameters/tax-brackets`, {
      params: new HttpParams().set('country', country),
    });
  }

  // ── Company parameters ──────────────────────────────────────────────────────

  listCompanyParameters(): Observable<CompanyPayrollParameter[]> {
    return this.http.get<CompanyPayrollParameter[]>(`${this.apiUrl}/company-parameters`);
  }

  /** A new parameter, a new value from a date, or a correction of the value recorded for that date. */
  recordCompanyParameter(body: CompanyPayrollParameterInput): Observable<CompanyPayrollParameter> {
    return this.http.post<CompanyPayrollParameter>(
      `${this.apiUrl}/company-parameters`,
      body,
      authorizing('set_company_parameter', { parameter: body.name, effective_from: this.day(body.effectiveFrom) }),
    );
  }

  /** Retire a parameter from the company's payroll (every version of it), or reinstate it. */
  setCompanyParameterActive({ id, name }: { id: string; name: string }, active: boolean): Observable<CompanyPayrollParameter[]> {
    return this.http.patch<CompanyPayrollParameter[]>(`${this.apiUrl}/company-parameters/${id}`, { active }, authorizing('toggle_company_parameter', { parameter: name }));
  }

  upsertContribution(body: StatutoryContribution, parameter: string): Observable<StatutoryContribution> {
    return this.http.put<StatutoryContribution>(`${this.apiUrl}/parameters/contributions`, body, authorizing('set_payroll_contribution', { parameter, effective_from: this.day(body.effectiveFrom) }));
  }

  upsertReference(body: StatutoryReference, referenceName: string): Observable<StatutoryReference> {
    return this.http.put<StatutoryReference>(`${this.apiUrl}/parameters/references`, body, authorizing('set_payroll_reference', { parameter: referenceName, effective_from: this.day(body.effectiveFrom) }));
  }

  /** The brackets are a set, not rows: a scale is replaced whole, as of a date. */
  replaceTaxScale(body: {
    countryCode: string;
    effectiveFrom: string;
    effectiveTo?: string | null;
    brackets: { lowerAnnual: number; upperAnnual?: number | null; rate: number; accumulatedTax: number }[];
  }): Observable<IncomeTaxBracket[]> {
    return this.http.put<IncomeTaxBracket[]>(`${this.apiUrl}/parameters/tax-brackets`, body, authorizing('replace_tax_scale', { effective_from: this.day(body.effectiveFrom) }));
  }

  /** What a termination would cost, before anybody commits to it. */
  previewSeverance(
    employeeId: string,
    body: { endDate: string; monthlySalary?: number; ordinarySalaryEarnedThisYear?: number },
  ): Observable<SeverancePreview> {
    return this.http.post<SeverancePreview>(
      `${this.apiUrl}/employees/${employeeId}/severance/preview`,
      body,
    );
  }

  /** An effective date is a calendar day: it must not move with the time zone. */
  private day(value: string): string {
    return this.format.date(value, 'date', { dateOnly: true });
  }
}
