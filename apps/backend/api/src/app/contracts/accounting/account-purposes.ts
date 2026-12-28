import type { AccountPurpose, AccountTypeCode } from '@virtex/shared/types';

import type { Queryable } from '../../common/database/queryable';
import { BadRequestError } from '../../i18n/localized.exception';
import { AccountRole } from './account-role.contract';

/**
 * Which account serves what: the one answer, for what a field offers and for what a save accepts.
 *
 * The rule lived in the web client, applied to a page of accounts already cut to a number, so a
 * supplier's bill offered eight of the thirteen it could be charged to. The server asked only
 * whether the account took entries — and a bill, not even that: through the API, or from a file,
 * a purchase could be charged to the cash or to what customers owe (audit 2026-12-27, FU-47).
 */

/**
 * Who moves an account that has an operational role: a process of the product, which keeps it equal
 * to its own records, or anybody writing a line.
 *
 * Written for every role on purpose: a new one does not compile until somebody decides. The list
 * the client kept named only the forbidden ones, and the unrealized exchange difference was missing
 * from it, so it was offered for a purchase.
 */
const KEPT_BY: Record<AccountRole, 'process' | 'anybody'> = {
  // Money: a bill creates a payable, and paying it is another document.
  [AccountRole.CASH]: 'process',
  [AccountRole.BANK]: 'process',
  // What customers owe, and what was collected ahead.
  [AccountRole.ACCOUNTS_RECEIVABLE]: 'process',
  [AccountRole.DOUBTFUL_ALLOWANCE]: 'process',
  [AccountRole.WITHHOLDING_RECEIVABLE]: 'process',
  [AccountRole.CUSTOMER_ADVANCES]: 'process',
  // What the company owes its suppliers.
  [AccountRole.ACCOUNTS_PAYABLE]: 'process',
  [AccountRole.GOODS_RECEIVED_NOT_INVOICED]: 'process',
  // Taxes: posted from the rates of the lines.
  [AccountRole.TAX_RECEIVABLE]: 'process',
  [AccountRole.TAX_PAYABLE]: 'process',
  [AccountRole.EXCISE_TAX_PAYABLE]: 'process',
  [AccountRole.WITHHOLDING_PAYABLE]: 'process',
  [AccountRole.SERVICE_CHARGE_PAYABLE]: 'process',
  // Equity with a meaning of its own.
  [AccountRole.RETAINED_EARNINGS]: 'process',
  [AccountRole.OPENING_BALANCE_EQUITY]: 'process',
  // Results of a process.
  [AccountRole.COST_OF_GOODS_SOLD]: 'process',
  [AccountRole.INVENTORY_ADJUSTMENT]: 'process',
  [AccountRole.CASH_OVER_SHORT]: 'process',
  [AccountRole.ACCUMULATED_DEPRECIATION]: 'process',
  [AccountRole.DEPRECIATION_EXPENSE]: 'process',
  [AccountRole.FOREX_GAIN_LOSS]: 'process',
  [AccountRole.UNREALIZED_FOREX_GAIN_LOSS]: 'process',
  [AccountRole.INFLATION_ADJUSTMENT]: 'process',
  // Payroll: posted by each run.
  [AccountRole.SALARY_EXPENSE]: 'process',
  [AccountRole.EMPLOYER_CONTRIBUTIONS_EXPENSE]: 'process',
  [AccountRole.PAYROLL_NET_PAYABLE]: 'process',
  [AccountRole.PENSION_CONTRIBUTIONS_PAYABLE]: 'process',
  [AccountRole.HEALTH_CONTRIBUTIONS_PAYABLE]: 'process',
  [AccountRole.OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE]: 'process',
  [AccountRole.PAYROLL_TAX_WITHHOLDING_PAYABLE]: 'process',
  // A supplier's bill for goods is charged to the stock, and samples are bought too.
  [AccountRole.INVENTORY]: 'anybody',
  [AccountRole.GIVEAWAY_EXPENSE]: 'anybody',
  [AccountRole.SALES_REVENUE]: 'anybody',
  [AccountRole.SERVICE_REVENUE]: 'anybody',
  [AccountRole.SALES_DISCOUNTS]: 'anybody',
};

const quoted = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(', ');

/** It carries lines: not a heading, not withdrawn, not blocked. */
const takesEntries = (a: string): string => `(${a}."isPostable" AND ${a}."isActive" AND NOT ${a}."is_blocked_for_posting")`;

const ofType = (a: string, ...types: AccountTypeCode[]): string => `${a}."type" IN (${quoted(types)})`;

const ofRole = (a: string, ...roles: AccountRole[]): string => `COALESCE(${a}."system_role", '') IN (${quoted(roles)})`;

const withoutRole = (a: string): string => `${a}."system_role" IS NULL`;

/** No process of the product keeps it. */
const free = (a: string): string =>
  `(${withoutRole(a)} OR ${ofRole(a, ...(Object.keys(KEPT_BY) as AccountRole[]).filter((role) => KEPT_BY[role] === 'anybody'))})`;

/** The account the company's settings name as its stock's, whatever role the chart gives it. */
const isInventory = (a: string): string =>
  `(${ofRole(a, AccountRole.INVENTORY)} OR EXISTS (SELECT 1 FROM "organization_settings" s WHERE s."organization_id" = ${a}."organization_id" AND s."default_inventory_id" = ${a}."id"))`;

/** The same for what the company owes its suppliers. */
const isPayables = (a: string): string =>
  `(${ofRole(a, AccountRole.ACCOUNTS_PAYABLE)} OR EXISTS (SELECT 1 FROM "organization_settings" s WHERE s."organization_id" = ${a}."organization_id" AND s."default_accounts_payable_id" = ${a}."id"))`;

/** Some account of the same chart is marked as cash or bank, be it one that takes entries or their heading. */
const moneyOfChart = (a: string, and = ''): string =>
  `EXISTS (SELECT 1 FROM "accounts" m WHERE m."organization_id" = ${a}."organization_id" AND ${ofRole('m', AccountRole.CASH, AccountRole.BANK)}${and})`;

/** The first three characters of its code, without what separates its parts. */
const block = (a: string): string => `LEFT(regexp_replace(${a}."code", '[^0-9A-Za-z]', '', 'g'), 3)`;

/**
 * The cash and bank accounts, and the ones a company opened beside them: a current asset numbered in
 * the same block (1121 beside 1120 «Bancos»), which is how a chart grows a second bank. In a chart
 * with no account marked as money — imported before the roles existed — any asset without a role.
 */
const isMoney = (a: string): string =>
  `(${takesEntries(a)} AND ${ofType(a, 'ASSET')} AND (${ofRole(a, AccountRole.CASH, AccountRole.BANK)} OR (${withoutRole(a)} AND (` +
  `(${a}."category" = 'CURRENT_ASSET' AND ${moneyOfChart(a, ` AND ${block('m')} = ${block(a)}`)}) OR NOT ${moneyOfChart(a)}))))`;

/** For each purpose, the condition an account of this alias meets. */
const SERVES: Record<AccountPurpose, (a: string) => string> = {
  any: () => 'TRUE',
  posting: takesEntries,
  // Something consumed now, or something that stays: never an income, a debt or the equity.
  purchase: (a) => `${takesEntries(a)} AND ${free(a)} AND ${ofType(a, 'EXPENSE', 'ASSET')}`,
  // What was bought goes down. Goods going back leave through an adjustment of the stock, and the
  // credit is taken off that account, never off the stock's own (QA R3-A10).
  supplier_credit: (a) =>
    `${takesEntries(a)} AND (${free(a)} OR ${ofRole(a, AccountRole.INVENTORY_ADJUSTMENT)}) AND ${ofType(a, 'EXPENSE', 'ASSET')} AND NOT ${isInventory(a)}`,
  supplier_opening: (a) => `${takesEntries(a)} AND NOT ${isPayables(a)}`,
  // The freight or customs bill was charged here, or its cost accrued: spreading it empties it.
  landed_cost: (a) => `${takesEntries(a)} AND ${free(a)} AND ${ofType(a, 'EXPENSE', 'ASSET', 'LIABILITY')} AND NOT ${isInventory(a)}`,
  money: isMoney,
  investment: (a) => `${takesEntries(a)} AND ${free(a)} AND ${ofType(a, 'ASSET')} AND NOT ${isInventory(a)}`,
  asset_cost: (a) =>
    `${takesEntries(a)} AND ${free(a)} AND ${ofType(a, 'ASSET')} AND ${a}."category" = 'NON_CURRENT_ASSET' AND ${a}."nature" = 'DEBIT'`,
  // The one the chart marks, or an asset of credit nature in a chart that predates the role.
  asset_accumulated_depreciation: (a) =>
    `${takesEntries(a)} AND ${ofType(a, 'ASSET')} AND (${ofRole(a, AccountRole.ACCUMULATED_DEPRECIATION)} OR (${withoutRole(a)} AND ${a}."nature" = 'CREDIT'))`,
  asset_depreciation_expense: (a) =>
    `${takesEntries(a)} AND ${ofType(a, 'EXPENSE')} AND (${ofRole(a, AccountRole.DEPRECIATION_EXPENSE)} OR ${withoutRole(a)})`,
  // Equity no process keeps, and not where the realized surplus goes (IAS 16.39-41).
  asset_revaluation_surplus: (a) =>
    `${takesEntries(a)} AND ${ofType(a, 'EQUITY')} AND ${withoutRole(a)} AND ${a}."category" <> 'RETAINED_EARNINGS'`,
  asset_acquisition: (a) => `${takesEntries(a)} AND ${a}."category" <> 'NON_CURRENT_ASSET'`,
  // Money, or what the buyer owes when it was sold on credit.
  asset_disposal_proceeds: (a) => `(${isMoney(a)} OR (${takesEntries(a)} AND ${ofRole(a, AccountRole.ACCOUNTS_RECEIVABLE)}))`,
  asset_gain: (a) => `${takesEntries(a)} AND ${free(a)} AND ${ofType(a, 'REVENUE')}`,
  asset_loss: (a) => `${takesEntries(a)} AND ${free(a)} AND ${ofType(a, 'EXPENSE')}`,
};

/** Inside a statement: the account of this alias serves this purpose. */
export function accountServes(alias: string, purpose: AccountPurpose): string {
  return `(${SERVES[purpose](alias)})`;
}

/**
 * Refuses an account that is not one of the company's, does not take entries, or does not serve what
 * it was chosen for — saying which one and why. Asked on every save that keeps a chosen account.
 */
export async function assertAccountsServe(
  db: Queryable,
  organizationId: string,
  accountIds: Iterable<string | null | undefined>,
  purpose: AccountPurpose,
): Promise<void> {
  const ids = [...new Set([...accountIds].filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const found = (await db.query(
    `SELECT a."id", a."code", a."name", ${takesEntries('a')} AS "open", ${accountServes('a', purpose)} AS "serves"
       FROM "accounts" a WHERE a."organization_id" = $1 AND a."id" = ANY($2::uuid[])`,
    [organizationId, ids],
  )) as Array<{ id: string; code: string; name: Record<string, string>; open: boolean; serves: boolean }>;
  if (found.length < ids.length) throw new BadRequestError('chart_of_accounts.choice.not_found');
  const refused = found.find((account) => !account.serves);
  if (!refused) return;
  const params = { code: refused.code, name: refused.name };
  throw new BadRequestError(refused.open ? `chart_of_accounts.choice.not_for.${purpose}` : 'chart_of_accounts.choice.takes_no_entries', params);
}

/** The same for one account. */
export async function assertAccountServes(
  db: Queryable,
  organizationId: string,
  accountId: string | null | undefined,
  purpose: AccountPurpose,
): Promise<void> {
  await assertAccountsServe(db, organizationId, [accountId], purpose);
}
