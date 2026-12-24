import { EntityManager, In } from 'typeorm';
import { accountPostingRefusal } from '@virtex/shared/types';
import { Account } from '../../chart-of-accounts/entities/account.entity';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { BadRequestError, ConflictError, UnprocessableEntityError } from '../../i18n/localized.exception';
import { organizationLedgerAccounts, type OrganizationControlAccounts } from '../../organizations/contracts/ledger-accounts.contract';
import type { Journal } from '../entities/journal.entity';

/** An account as a person names it: its own name in the books' language, or its code. */
export function accountLabel(account: Pick<Account, 'code' | 'name'>): string {
  const name = account.name as Record<string, string> | string | undefined;
  if (typeof name === 'string') return name;
  if (!name) return account.code;
  return name['es'] ?? Object.values(name)[0] ?? account.code;
}

/**
 * Refuses an account that does not take a new entry on `date`, saying why (C-04). Without a date, only
 * what the account itself refuses: its dates are judged against each entry's own, when it is posted.
 */
export function assertPostable(account: Account, date: string | null): void {
  const asDay = (value: Date | string | null | undefined): string | null =>
    value === null || value === undefined ? null : typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
  const effectiveFrom = asDay(account.effectiveFrom);
  const effectiveTo = asDay(account.effectiveTo);
  const params = { code: account.code, p2: accountLabel(account) };
  switch (accountPostingRefusal({ ...account, effectiveFrom, effectiveTo }, date)) {
    case null:
      return;
    case 'heading':
      throw new BadRequestError('journal_entries.account_code_p2_does_not_accept', params);
    case 'inactive':
      throw new ConflictError('journal_entries.account_inactive', params);
    case 'blocked':
      throw new ConflictError('journal_entries.account_code_p2_locked_new_transactions', params);
    case 'not_yet_effective':
      throw new UnprocessableEntityError('financial_reporting.account_code_not_valid_until_effective', {
        code: account.code,
        effectiveFrom,
      });
    case 'expired':
      throw new UnprocessableEntityError('financial_reporting.account_code_expired_effective', {
        code: account.code,
        effectiveTo,
      });
  }
}

/** Refuses an entry a person wrote in a journal that belongs to a process of the product (C-10). */
export function assertAcceptsManualEntries(journal: Journal): void {
  if (journal.acceptsManualEntries === false) {
    throw new UnprocessableEntityError('journal_entries.journal_takes_no_manual_entries', {
      code: journal.code,
      name: journal.name,
    });
  }
}

/** Whom a control account's balance is owed by or to, or `stock` when only inventory moves it. */
export type ControlledBy = 'customer' | 'supplier' | 'stock';

/**
 * What a control account answers to: its balance is the total of a subledger, so a line on it must
 * be a line of that subledger too. The company's settings may point one of these at an account of
 * its own, which then is the control account.
 */
export function controlledBy(account: Pick<Account, 'id' | 'systemRole'>, control: OrganizationControlAccounts): ControlledBy | null {
  const { systemRole: role, id } = account;
  if (role === AccountRole.ACCOUNTS_RECEIVABLE || role === AccountRole.CUSTOMER_ADVANCES || id === control.receivableId || id === control.customerAdvancesId) {
    return 'customer';
  }
  if (role === AccountRole.ACCOUNTS_PAYABLE || id === control.payableId) return 'supplier';
  if (role === AccountRole.INVENTORY || id === control.inventoryId) return 'stock';
  return null;
}

/**
 * An entry a person wrote on a control account names the customer or the supplier, and never touches
 * inventory (C-08). A 50,000 entry on receivables with no customer left the ledger saying 63,600 and
 * the invoices 13,600, with nobody able to say whose the difference was. Stock is quantity as well as
 * value: only the inventory module moves both.
 *
 * The accounting of a document names its party too, whichever module writes it; the one thing it may do
 * and a person may not is move stock (`byHand`).
 *
 * Banks and cash are not here on purpose: a bank charge is a manual entry, and the reconciliation is
 * what ties the account to the bank.
 */
export async function assertControlAccounts(
  manager: EntityManager,
  organizationId: string,
  lines: ReadonlyArray<{ accountId: string; customerId?: string; supplierId?: string }>,
  accounts: ReadonlyMap<string, Account>,
  control: OrganizationControlAccounts,
  options: { byHand: boolean } = { byHand: true },
): Promise<void> {
  lines.forEach((line, index) => {
    const account = accounts.get(line.accountId);
    if (account) assertControlLine(line, index + 1, account, control, options);
  });
  await assertPartiesOf(manager, organizationId, 'customers', lines.map((line) => line.customerId));
  await assertPartiesOf(manager, organizationId, 'suppliers', lines.map((line) => line.supplierId));
}

/**
 * What the lines of an entry to be written later must meet — a recurring one, a template's, an
 * auditor's proposal — asked when they are saved, which is when whoever can correct them is there.
 * On `date`, or whatever their date when it is not known yet.
 */
export async function assertLinesPostable(
  manager: EntityManager,
  organizationId: string,
  lines: ReadonlyArray<{ accountId: string; customerId?: string; supplierId?: string }>,
  date: string | null,
): Promise<void> {
  const ids = [...new Set(lines.map((line) => line.accountId))];
  const found = ids.length ? await manager.find(Account, { where: { organizationId, id: In(ids) } }) : [];
  const accounts = new Map(found.map((account) => [account.id, account]));
  lines.forEach((line, index) => {
    const account = accounts.get(line.accountId);
    if (!account) throw new BadRequestError('journal_entries.stored_line_account_not_found', { line: index + 1 });
    assertPostable(account, date);
  });
  const settings = await organizationLedgerAccounts(manager, organizationId);
  if (settings) await assertControlAccounts(manager, organizationId, lines, accounts, settings.control);
}

/** The rule of one line, for whoever reports it line by line — the import. */
export function assertControlLine(
  line: { customerId?: string; supplierId?: string },
  lineNumber: number,
  account: Pick<Account, 'id' | 'code' | 'name' | 'systemRole'>,
  controlAccounts: OrganizationControlAccounts,
  options: { byHand: boolean } = { byHand: true },
): void {
  const params = { line: lineNumber, code: account.code, account: accountLabel(account) };
  const control = controlledBy(account, controlAccounts);
  if (control === 'stock' && options.byHand) throw new UnprocessableEntityError('journal_entries.inventory_moves_through_its_module', params);
  if (control === 'customer' && !line.customerId) throw new UnprocessableEntityError('journal_entries.line_needs_customer', params);
  if (control === 'supplier' && !line.supplierId) throw new UnprocessableEntityError('journal_entries.line_needs_supplier', params);
  if (line.customerId && line.supplierId) throw new BadRequestError('journal_entries.line_names_one_party', params);
}

/** Every customer or supplier a line names is one of this company's. */
async function assertPartiesOf(
  manager: EntityManager,
  organizationId: string,
  table: 'customers' | 'suppliers',
  named: ReadonlyArray<string | undefined>,
): Promise<void> {
  const ids = [...new Set(named.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  const [found] = await manager.query<Array<{ count: number }>>(
    `SELECT count(*)::int AS count FROM "${table}" WHERE "organization_id" = $1 AND "id" = ANY($2::uuid[])`,
    [organizationId, ids],
  );
  if (found.count !== ids.length) {
    throw new UnprocessableEntityError(
      table === 'customers' ? 'journal_entries.customer_not_of_company' : 'journal_entries.supplier_not_of_company',
    );
  }
}
