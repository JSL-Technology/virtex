import { EntityManager } from 'typeorm';
import { BadRequestError } from '../../i18n/localized.exception';
import { companySettingsOf } from './company.contract';
import { OrganizationSettings } from '../entities/organization-settings.entity';

/**
 * The currency a company keeps its books in — what a document, an entry or a report with no
 * currency of its own is stated in.
 *
 * The one place that reads it. It used to be read in some thirty places, each with its own
 * `?? 'USD'` for a company whose settings row was not there: a Dominican company's posting, its
 * aging report or its purchase order then silently came out in dollars, with an exchange rate of
 * one, in books kept in pesos. A company without settings has not been provisioned — signup and
 * reprovisioning write the row with the market's currency — and nothing can be stated for it
 * correctly until it is, so the answer is a refusal that says so, not a guess.
 */
export async function organizationBaseCurrency(manager: EntityManager, organizationId: string): Promise<string> {
  const currency = await findOrganizationBaseCurrency(manager, organizationId);
  if (!currency) throw new BadRequestError('shared.organization_settings_not_found');
  return currency;
}

/**
 * The same, for a reader that can honestly do without it and says so — a readiness report that
 * lists the missing settings as a gap, a notice that prints the bare figure. Never a default: the
 * caller decides what "not known yet" looks like, in the open.
 */
export async function findOrganizationBaseCurrency(manager: EntityManager, organizationId: string): Promise<string | null> {
  const settings = await companySettingsOf(manager, organizationId);
  return settings?.baseCurrency ? settings.baseCurrency.toUpperCase() : null;
}

/**
 * The company's settings row, created with `baseCurrency` when it has none; a currency already on
 * file is kept (re-provisioning never moves the books' currency). Returns the currency in force.
 *
 * Organizations owns the row, so it is the one that writes it; the books provisioner asks for it
 * here instead of saving another module's entity (ARQ-03).
 */
export async function ensureOrganizationSettings(
  manager: EntityManager,
  organizationId: string,
  baseCurrency: string,
): Promise<string> {
  const existing = await findOrganizationBaseCurrency(manager, organizationId);
  if (existing) return existing;
  await manager
    .createQueryBuilder()
    .insert()
    .into(OrganizationSettings)
    .values({ organizationId, baseCurrency })
    .orIgnore()
    .execute();
  return (await findOrganizationBaseCurrency(manager, organizationId)) ?? baseCurrency;
}
