import { EntityManager } from 'typeorm';
import { AccountRole } from '../contracts/accounting/account-role.contract';
import { AccountDeterminationRegistry } from '../contracts/accounting/account-determination.contract';
import { BadRequestError } from '../i18n/localized.exception';

/**
 * Whether the account is the inventory control account: the one the settings point at, or the one
 * the chart tags as inventory. Both, because a person may have re-pointed the setting and the old
 * tagged account is still inventory on the balance sheet.
 */
export async function isInventoryAccount(
  accounts: AccountDeterminationRegistry,
  manager: EntityManager,
  organizationId: string,
  accountId: string,
): Promise<boolean> {
  if ((await accounts.accountFor(manager, organizationId, AccountRole.INVENTORY)) === accountId) return true;
  return (await accounts.account(manager, organizationId, accountId))?.systemRole === AccountRole.INVENTORY;
}

export async function assertPostableAccount(
  accounts: AccountDeterminationRegistry,
  manager: EntityManager,
  organizationId: string,
  accountId: string,
): Promise<void> {
  const account = await accounts.account(manager, organizationId, accountId);
  if (!account) throw new BadRequestError('accounts_payable.account_not_found');
  if (!account.isActive || !account.isPostable) {
    throw new BadRequestError('accounts_payable.account_not_postable', { code: account.code, name: account.name });
  }
}
