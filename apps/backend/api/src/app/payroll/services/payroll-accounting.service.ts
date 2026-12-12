import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import {
  DefaultLedger,
  LedgerPostingContext,
  LedgerPostingLine,
  LedgerPostingRegistry,
} from '../../contracts/ledger-posting/ledger-posting.contract';
import { SYSTEM_JOURNALS } from '../../contracts/ledger-posting/system-journals';
import { AccountDeterminationRegistry } from '../../contracts/accounting/account-determination.contract';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { BadRequestError } from '../../i18n/localized.exception';
import { sumAmounts } from '../../common/money';
import { PayrollRun } from '../entities/payroll-run.entity';
import { Payslip, PayslipContribution } from '../entities/payslip.entity';
import { described, LedgerText } from '../../contracts/ledger-posting/ledger-text';

/**
 * Posts a payroll run to the general ledger — one balanced, idempotent entry.
 *
 * ## The contract with Contabilidad
 *
 * The audit's requirement is that Contabilidad receives amounts already balanced and validated, not
 * a total it must trust. This builds the entry from the run's own payslips, routes every figure to
 * an account resolved from `OrganizationSettings` (never a substitute), and hands it to
 * `JournalEntriesService`, which re-validates the balance in cents and refuses an unbalanced entry.
 * The posting is idempotent on `payroll:{runId}` — an approval retried after a crash returns the
 * entry the first attempt wrote rather than posting the wage bill twice.
 *
 * ## The entry
 *
 *   DR  Salary expense                     gross remuneration
 *   DR  Employer contributions expense     every statutory employer share + employer concepts
 *       CR  Net wages payable              what employees take home
 *       CR  Pension contributions payable  employee + employer shares of PENSION contributions
 *       CR  Health contributions payable   employee + employer shares of HEALTH contributions
 *       CR  Other contributions payable    every OTHER statutory contribution
 *       CR  Income tax withholding payable income tax withheld
 *       CR  Accounts payable               any other employee deduction
 *
 * which balances by construction: net = gross − (employee contributions + income tax + other), so
 * the credits sum to gross + the employer shares, exactly the debits.
 *
 * Which liability a contribution goes to is the contribution's BUCKET, declared by the country's
 * strategy (audit 2026-11-07, JUR-01): DO puts AFP in PENSION, SFS in HEALTH, SRL and INFOTEP in
 * OTHER; a second country's funds route themselves with no change here.
 */
/**
 * Who posts, as the run service knows it. The reason and the idempotency key are this service's: a
 * caller's `systemReason` is accepted and overridden, so a run is always recorded as a run.
 */
export type PayrollPostingContext = Omit<LedgerPostingContext, 'systemReason' | 'idempotencyKey'> & { systemReason?: string };

/** Every account a payroll run or its payment can post to, resolved together (ARQ-02). */
const PAYROLL_ROLES = [
  AccountRole.SALARY_EXPENSE,
  AccountRole.EMPLOYER_CONTRIBUTIONS_EXPENSE,
  AccountRole.PAYROLL_NET_PAYABLE,
  AccountRole.PENSION_CONTRIBUTIONS_PAYABLE,
  AccountRole.HEALTH_CONTRIBUTIONS_PAYABLE,
  AccountRole.OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE,
  AccountRole.PAYROLL_TAX_WITHHOLDING_PAYABLE,
  AccountRole.ACCOUNTS_PAYABLE,
] as const;

@Injectable()
export class PayrollAccountingService {
  private readonly logger = new Logger(PayrollAccountingService.name);

  constructor(
    /** The ledger through its contract: posting, words, the default ledger (ARQ-02). */
    private readonly ledgerPosting: LedgerPostingRegistry,
    /** Which account each concept posts to: the one rule every subledger shares (ARQ-02). */
    private readonly accountDetermination: AccountDeterminationRegistry,
  ) {}

  async postRun(
    manager: EntityManager,
    run: PayrollRun,
    payslips: Payslip[],
    context: PayrollPostingContext,
  ): Promise<string> {
    const ledger = await this.requireDefaultLedger(manager, run.organizationId);
    if (run.currencyCode !== ledger.currency) {
      // Payroll in a currency other than the books' would need conversion at the run date; refused
      // loudly rather than posted at an implicit 1:1 rate.
      throw new BadRequestError('payroll.payroll_currency_p1_differs_from_ledger', {
        p1: run.currencyCode,
        p2: ledger.currency,
      });
    }

    await this.requirePayrollJournal(manager, run.organizationId);

    const accounts = this.requireAccounts(
      await this.accountDetermination.accountsFor(manager, run.organizationId, PAYROLL_ROLES),
    );

    // Aggregate the run in cents-accurate sums. Amounts may be negative when the run is an
    // adjustment (a delta), which is why the posting below is sign-aware.
    const salaryExpense = sumAmounts(payslips.map((p) => p.grossEarnings));
    const contributions = payslips.flatMap((p) => p.statutoryContributions ?? []);
    const bucketTotal = (bucket: PayslipContribution['bucket']) =>
      sumAmounts(
        contributions.filter((c) => c.bucket === bucket).flatMap((c) => [c.employeeAmount, c.employerAmount]),
      );
    const employerExpense = sumAmounts(
      payslips.flatMap((p) => [p.statutoryEmployerContributions, p.otherEmployerContributions]),
    );
    const netPayable = sumAmounts(payslips.map((p) => p.netPay));
    const pensionPayable = bucketTotal('PENSION');
    const healthPayable = bucketTotal('HEALTH');
    const otherContributionsPayable = bucketTotal('OTHER');
    const isrPayable = sumAmounts(payslips.map((p) => p.incomeTax));
    const otherPayable = sumAmounts(payslips.map((p) => p.otherDeductions));
    const employerBenefitsPayable = sumAmounts(payslips.map((p) => p.otherEmployerContributions));

    const ledgerId = ledger.id;
    const lines: LedgerPostingLine[] = [];
    // Sign-aware: a positive figure posts to its natural side; a negative one (an adjustment that
    // reduces a previously-booked amount) posts to the opposite side. The entry still balances because
    // a delta of two balanced entries is itself balanced.
    const post = (accountId: string, amount: number, naturalDebit: boolean, description: LedgerText | string) => {
      if (amount === 0) return;
      const onDebit = naturalDebit === amount > 0;
      const value = Math.abs(amount);
      lines.push(
        onDebit
          ? { accountId, debit: value, credit: 0, ...described(description), valuations: [{ ledgerId, debit: value, credit: 0 }] }
          : { accountId, debit: 0, credit: value, ...described(description), valuations: [{ ledgerId, debit: 0, credit: value }] },
      );
    };
    const debit = (accountId: string, amount: number, description: LedgerText | string) => post(accountId, amount, true, description);
    const credit = (accountId: string, amount: number, description: LedgerText | string) => post(accountId, amount, false, description);

    //  El relato del asiento en el idioma en que se llevan los libros del inquilino. Nombra la clase
    //  de pasivo; la institución ya la nombra la cuenta (AFP, IMSS…), que es del paquete del país.
    const words = await this.ledgerPosting.describeAll(manager, run.organizationId, {
      salary: { key: 'ledger.payroll.salary_expense' },
      employer: { key: 'ledger.payroll.employer_contributions' },
      net: { key: 'ledger.payroll.net_payable' },
      pension: { key: 'ledger.payroll.pension_payable' },
      health: { key: 'ledger.payroll.health_payable' },
      otherContributions: { key: 'ledger.payroll.other_contributions_payable' },
      isr: { key: 'ledger.payroll.isr_payable' },
      otherDeductions: { key: 'ledger.payroll.other_deductions' },
      employerBenefits: { key: 'ledger.payroll.employer_benefits' },
      entry: { key: 'ledger.payroll.run', params: { run: run.name } },
    });

    debit(accounts.salaryExpense, salaryExpense, words.salary);
    debit(accounts.employerContributionsExpense, employerExpense, words.employer);
    credit(accounts.netPayable, netPayable, words.net);
    credit(accounts.pensionPayable, pensionPayable, words.pension);
    credit(accounts.healthPayable, healthPayable, words.health);
    credit(accounts.otherContributionsPayable, otherContributionsPayable, words.otherContributions);
    credit(accounts.isrWithholdingPayable, isrPayable, words.isr);
    if (otherPayable !== 0 || employerBenefitsPayable !== 0) {
      if (!accounts.accountsPayable) {
        throw new BadRequestError('payroll.no_account_configured_other_deductions_benefits');
      }
      credit(accounts.accountsPayable, otherPayable, words.otherDeductions);
      credit(accounts.accountsPayable, employerBenefitsPayable, words.employerBenefits);
    }

    if (lines.length < 2) {
      throw new BadRequestError('payroll.run_has_no_amounts_post');
    }

    const entry = await this.ledgerPosting.post(
      manager,
      run.organizationId,
      {
        journalCode: SYSTEM_JOURNALS.payroll.code,
        date: run.periodEnd,
        ...described(words.entry),
        kind: 'SYSTEM_GENERATED',
        lines,
      },
      { ...context, idempotencyKey: `payroll:${run.id}`, systemReason: 'payroll-run' },
    );

    this.logger.log(`Nómina ${run.id} contabilizada en asiento ${entry.id}.`);
    return entry.id;
  }

  /**
   * Post the disbursement of an approved run: the net wages leave the bank and the payable clears.
   *
   *   DR  Net wages payable   the liability approval created
   *       CR  Bank            the cash that actually left
   *
   * Idempotent on `payroll-payment:{runId}`, so a retried settlement never double-credits the bank.
   * A zero net (an adjustment that only moved employer costs) books nothing. A negative net (a
   * clawback) reverses the sides. The bank/cash GL account is chosen by treasury and passed in.
   */
  async postPayment(
    manager: EntityManager,
    run: PayrollRun,
    bankGlAccountId: string,
    netAmount: number,
    context: PayrollPostingContext,
    /** When the money left; the run's planned pay date only for callers that do not know. */
    paymentDate?: string,
  ): Promise<string | null> {
    if (netAmount === 0) return null;

    const ledger = await this.requireDefaultLedger(manager, run.organizationId);
    await this.requirePayrollJournal(manager, run.organizationId);
    const netPayableAccount = await this.accountDetermination.accountFor(
      manager,
      run.organizationId,
      AccountRole.PAYROLL_NET_PAYABLE,
    );
    if (!netPayableAccount) {
      throw new BadRequestError('payroll.payroll_ledger_accounts_not_configured_p1', { p1: 'Sueldos por pagar' });
    }

    const ledgerId = ledger.id;
    const value = Math.abs(netAmount);
    const payableOnDebit = netAmount > 0; // paying the liability down is a debit to it
    const paid = await this.ledgerPosting.describeAll(manager, run.organizationId, {
      settled: { key: 'ledger.payroll.net_paid' },
      reversed: { key: 'ledger.payroll.net_adjusted' },
      bankOut: { key: 'ledger.payroll.bank_out' },
      bankBack: { key: 'ledger.payroll.bank_back' },
      entry: { key: 'ledger.payroll.payment', params: { run: run.name } },
    });
    const lines: LedgerPostingLine[] = [
      payableOnDebit
        ? { accountId: netPayableAccount, debit: value, credit: 0, ...described(paid.settled), valuations: [{ ledgerId, debit: value, credit: 0 }] }
        : { accountId: netPayableAccount, debit: 0, credit: value, ...described(paid.reversed), valuations: [{ ledgerId, debit: 0, credit: value }] },
      payableOnDebit
        ? { accountId: bankGlAccountId, debit: 0, credit: value, ...described(paid.bankOut), valuations: [{ ledgerId, debit: 0, credit: value }] }
        : { accountId: bankGlAccountId, debit: value, credit: 0, ...described(paid.bankBack), valuations: [{ ledgerId, debit: value, credit: 0 }] },
    ];

    const entry = await this.ledgerPosting.post(
      manager,
      run.organizationId,
      {
        journalCode: SYSTEM_JOURNALS.payroll.code,
        date: paymentDate ?? run.payDate,
        ...described(paid.entry),
        kind: 'SYSTEM_GENERATED',
        lines,
      },
      { ...context, idempotencyKey: `payroll-payment:${run.id}`, systemReason: 'payroll-payment' },
    );
    this.logger.log(`Pago de nómina ${run.id} contabilizado en asiento ${entry.id}.`);
    return entry.id;
  }

  /** Every payroll account, or a clear error naming the ones the tenant has not configured. */
  private async requireDefaultLedger(manager: EntityManager, organizationId: string): Promise<DefaultLedger> {
    const ledger = await this.ledgerPosting.defaultLedger(manager, organizationId);
    if (!ledger) throw new BadRequestError('accounting.default_ledger_not_found');
    return ledger;
  }

  private async requirePayrollJournal(manager: EntityManager, organizationId: string): Promise<void> {
    const code = SYSTEM_JOURNALS.payroll.code;
    if (!(await this.ledgerPosting.hasJournal(manager, organizationId, code))) {
      throw new BadRequestError('journal_entries.journal_code_not_found', { code });
    }
  }

  private requireAccounts(resolved: Record<(typeof PAYROLL_ROLES)[number], string | null>) {
    const missing: string[] = [];
    const need = (id: string | null | undefined, label: string): string => {
      if (!id) {
        missing.push(label);
        return '';
      }
      return id;
    };

    const accounts = {
      salaryExpense: need(resolved[AccountRole.SALARY_EXPENSE], 'Gasto de sueldos'),
      employerContributionsExpense: need(
        resolved[AccountRole.EMPLOYER_CONTRIBUTIONS_EXPENSE],
        'Gasto de aportes patronales',
      ),
      netPayable: need(resolved[AccountRole.PAYROLL_NET_PAYABLE], 'Sueldos por pagar'),
      pensionPayable: need(resolved[AccountRole.PENSION_CONTRIBUTIONS_PAYABLE], 'Aportes de pensión por pagar'),
      healthPayable: need(resolved[AccountRole.HEALTH_CONTRIBUTIONS_PAYABLE], 'Aportes de salud por pagar'),
      otherContributionsPayable: need(
        resolved[AccountRole.OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE],
        'Otros aportes laborales por pagar',
      ),
      isrWithholdingPayable: need(
        resolved[AccountRole.PAYROLL_TAX_WITHHOLDING_PAYABLE],
        'Impuesto sobre la renta retenido por pagar',
      ),
      accountsPayable: resolved[AccountRole.ACCOUNTS_PAYABLE],
    };

    if (missing.length > 0) {
      throw new BadRequestError('payroll.payroll_ledger_accounts_not_configured_p1', {
        p1: missing.join('; '),
      });
    }
    return accounts;
  }
}
