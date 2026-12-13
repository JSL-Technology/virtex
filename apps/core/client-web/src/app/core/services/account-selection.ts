import { Account } from '../models/account.model';

/**
 * Which accounts a picker may offer, and why the answer is not "all of them".
 *
 * ## The problem this solves
 *
 * A chart of accounts contains two very different kinds of account. Most are there to be posted to
 * by a person: rent, fuel, professional fees, a piece of equipment. A handful are **control
 * accounts** — Accounts Receivable, Accounts Payable, the VAT accounts, Cash — whose balance is
 * owned by a sub-ledger or by the tax engine, and which a person must never post to by hand: doing
 * so breaks the one reconciliation that proves the sub-ledger and the ledger agree.
 *
 * The vendor-bill form offered every postable expense or asset account, which meant it invited the
 * operator to charge a purchase to **Cash** or to **Accounts Receivable**. Neither is ever right,
 * and the second one silently corrupts the ageing report.
 *
 * `systemRole` is how the tenant's chart says which account plays which part, and it is already
 * what every automatic posting resolves against. Reading the same field here is what keeps the
 * pickers and the postings from disagreeing.
 */

/**
 * Roles a human must not charge a document line to.
 *
 * `INVENTORY` is deliberately NOT here: buying stock legitimately debits inventory, and that is a
 * line somebody types on a purchase. Everything else on this list is either money (settled by a
 * payment, not by a bill), a sub-ledger's control account, a tax account the engine owns, or an
 * equity account with a specific meaning that a manual charge would destroy.
 */
export const CONTROL_ACCOUNT_ROLES: ReadonlySet<string> = new Set([
  // Money: a bill creates a payable; paying it is a separate document.
  'CASH',
  'BANK',
  // Receivables sub-ledger.
  'ACCOUNTS_RECEIVABLE',
  'DOUBTFUL_ALLOWANCE',
  'WITHHOLDING_RECEIVABLE',
  'CUSTOMER_ADVANCES',
  // Payables sub-ledger — the credit side of the very document being written.
  'ACCOUNTS_PAYABLE',
  // Tax: posted by the tax engine from the rates on the lines, never typed.
  'TAX_RECEIVABLE',
  'TAX_PAYABLE',
  'EXCISE_TAX_PAYABLE',
  'WITHHOLDING_PAYABLE',
  'SERVICE_CHARGE_PAYABLE',
  // Equity with a defined meaning.
  'RETAINED_EARNINGS',
  'OPENING_BALANCE_EQUITY',
  // Posted by the processes that own them.
  'COST_OF_GOODS_SOLD',
  'INVENTORY_ADJUSTMENT',
  'CASH_OVER_SHORT',
  'ACCUMULATED_DEPRECIATION',
  'FOREX_GAIN_LOSS',
  'INFLATION_ADJUSTMENT',
  // Payroll: every one of these is posted by a payroll run.
  'SALARY_EXPENSE',
  'EMPLOYER_CONTRIBUTIONS_EXPENSE',
  'PAYROLL_NET_PAYABLE',
  'PENSION_CONTRIBUTIONS_PAYABLE',
  'HEALTH_CONTRIBUTIONS_PAYABLE',
  'OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE',
  'PAYROLL_TAX_WITHHOLDING_PAYABLE',
]);

/** Postable, not blocked, and not a control account. The floor every picker stands on. */
export function isChargeable(account: Account): boolean {
  return (
    account.isPostable &&
    !account.isBlockedForPosting &&
    account.isActive &&
    !CONTROL_ACCOUNT_ROLES.has(account.systemRole ?? '')
  );
}

/**
 * The accounts a purchase line may be charged to.
 *
 * Expense and asset: a bill buys either something consumed now or something capitalised. Revenue,
 * liability and equity accounts are not a purchase, and offering them is how a supplier invoice
 * ends up credited to sales.
 */
export function chargeableExpenseAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter(
    (account) =>
      isChargeable(account) && (account.type === 'EXPENSE' || account.type === 'ASSET'),
  );
}

/**
 * The accounts a treasury bank account may be mapped onto.
 *
 * The inverse of the rule above: here a control role is exactly what is wanted, but only the money
 * ones. The picker offered every postable account, so a bank account could be pointed at Accounts
 * Receivable — after which every deposit would have debited what customers owe us.
 *
 * An asset account with no role at all is allowed: a tenant whose chart predates the role field
 * still has to be able to map their bank, and refusing them would make the screen unusable rather
 * than safe.
 */
export function bankLedgerAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter((account) => {
    if (!account.isPostable || account.isBlockedForPosting || !account.isActive) return false;
    if (account.type !== 'ASSET') return false;
    const role = account.systemRole ?? '';
    return role === '' || role === 'CASH' || role === 'BANK';
  });
}

/**
 * The accounts a bank account's movements can be posted to: money, and nothing else (QA A-06).
 *
 * `bankLedgerAccounts` let through every role-less asset, so the bank-account form offered
 * prepaid expenses, property and equipment and intangibles (1160, 1210, 1230) as if they were
 * bank accounts. This keeps the CASH/BANK role accounts and, for tenants that opened more bank
 * accounts than the chart provided, role-less CURRENT assets numbered in the same block as one of
 * them (1121, 1122… next to 1120 "Bancos") — the way a chart grows a second bank.
 */
export function moneyLedgerAccounts(accounts: readonly Account[]): Account[] {
  const usable = accounts.filter(
    (account) =>
      account.isPostable && !account.isBlockedForPosting && account.isActive && account.type === 'ASSET',
  );
  const money = usable.filter((account) => account.systemRole === 'CASH' || account.systemRole === 'BANK');
  const blocks = new Set(money.map((account) => String(account.code ?? '').slice(0, 3)).filter(Boolean));
  const siblings = usable.filter(
    (account) =>
      !account.systemRole &&
      account.category === 'CURRENT_ASSET' &&
      blocks.has(String(account.code ?? '').slice(0, 3)),
  );
  // A chart without the roles (imported before they existed) keeps the old, looser behaviour.
  return money.length ? [...money, ...siblings] : bankLedgerAccounts(accounts);
}


/** Postable, active and not blocked: an account that can carry a line at all. */
function postable(account: Account): boolean {
  return account.isPostable && !account.isBlockedForPosting && account.isActive;
}

/**
 * Where a fixed asset's cost sits: a non-current asset carried on the debit side, and not one of
 * the accounts a process owns.
 */
export function fixedAssetCostAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter(
    (account) =>
      isChargeable(account) &&
      account.type === 'ASSET' &&
      account.category === 'NON_CURRENT_ASSET' &&
      account.nature === 'DEBIT',
  );
}

/**
 * The contra account a fixed asset's depreciation accumulates in: the one the chart marks for it,
 * or an asset account of credit nature in a chart that predates the role.
 */
export function accumulatedDepreciationAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter(
    (account) =>
      postable(account) &&
      account.type === 'ASSET' &&
      (account.systemRole === 'ACCUMULATED_DEPRECIATION' || (!account.systemRole && account.nature === 'CREDIT')),
  );
}

/**
 * Where a class's revaluation surplus accumulates (IAS 16.39): an equity account no process owns —
 * not retained earnings, where the realized surplus goes, nor the year's result.
 */
export function revaluationSurplusAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter(
    (account) => postable(account) && account.type === 'EQUITY' && account.category !== 'RETAINED_EARNINGS' && !account.systemRole,
  );
}

/** Where each month's depreciation is charged: an expense account. */
export function depreciationExpenseAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter(
    (account) =>
      postable(account) &&
      account.type === 'EXPENSE' &&
      (!account.systemRole || account.systemRole === 'DEPRECIATION_EXPENSE'),
  );
}

/** Where the proceeds of selling an asset go: money, or a receivable when it was sold on credit. */
export function disposalProceedsAccounts(accounts: readonly Account[]): Account[] {
  const receivables = accounts.filter((account) => postable(account) && account.systemRole === 'ACCOUNTS_RECEIVABLE');
  return [...moneyLedgerAccounts(accounts), ...receivables];
}

/** A gain on a disposal is income; a loss is an expense. Neither is an account a process owns. */
export function disposalResultAccounts(accounts: readonly Account[], side: 'gain' | 'loss'): Account[] {
  return accounts.filter((account) => isChargeable(account) && account.type === (side === 'gain' ? 'REVENUE' : 'EXPENSE'));
}
