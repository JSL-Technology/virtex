import { EntityManager } from 'typeorm';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { BadRequestError } from '../i18n/localized.exception';

/** The account exists in this company, is active and takes postings. */
export async function assertPostableAccount(manager: EntityManager, organizationId: string, accountId: string): Promise<void> {
  const account = await manager.findOne(Account, { where: { id: accountId, organizationId } });
  if (!account) throw new BadRequestError('fixed_assets.account_not_found');
  if (!account.isActive || !account.isPostable) {
    throw new BadRequestError('fixed_assets.account_not_postable', { code: account.code, name: account.name });
  }
}

/**
 * An account the register itself carries an asset on — its cost, its depreciation, its impairment
 * (FINB-16): postable, and never restated for exchange. An asset is a non-monetary item carried at
 * the rate of the day it was bought (IAS 21.23(b)); an account marked to be revalued would restate
 * the foreign amount its acquisition line keeps, and one locked to a foreign currency could not
 * take the depreciation, which is in the books' currency.
 */
export async function assertRegisterAccount(manager: EntityManager, organizationId: string, accountId: string, baseCurrency: string): Promise<void> {
  await assertPostableAccount(manager, organizationId, accountId);
  const account = await manager.findOne(Account, { where: { id: accountId, organizationId } });
  if (!account) return;
  if (account.fxTreatment === 'REVALUED') throw new BadRequestError('fixed_assets.register_account_revalued', { code: account.code });
  if (account.currency && account.currency.toUpperCase() !== baseCurrency.toUpperCase()) {
    throw new BadRequestError('fixed_assets.register_account_has_currency', { code: account.code, currency: account.currency.toUpperCase() });
  }
}
