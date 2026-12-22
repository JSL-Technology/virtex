import type { EntityManager } from 'typeorm';
import { OrganizationSettings } from '../entities/organization-settings.entity';

/**
 * The accounts the company's settings point its subledgers at: each one is a control account, whose
 * balance is the total of a subledger, whatever role the chart gives it.
 */
export interface OrganizationControlAccounts {
  receivableId: string | null;
  customerAdvancesId: string | null;
  payableId: string | null;
  inventoryId: string | null;
}

/** What the general ledger itself needs from the company's settings to put an entry in its books. */
export interface OrganizationLedgerAccounts {
  baseCurrency: string;
  /** Where the cent a currency conversion leaves over is booked. */
  exchangeDifferenceId: string | null;
  retainedEarningsId: string | null;
  control: OrganizationControlAccounts;
}

/**
 * Read inside the caller's transaction; null for a company that has no settings yet. One reading for
 * the entry, its import, its templates and its adjustments, instead of the settings row in each.
 */
export async function organizationLedgerAccounts(
  manager: EntityManager,
  organizationId: string,
): Promise<OrganizationLedgerAccounts | null> {
  const settings = await manager.findOne(OrganizationSettings, { where: { organizationId } });
  if (!settings) return null;
  return {
    baseCurrency: settings.baseCurrency,
    exchangeDifferenceId: settings.defaultForexGainLossAccountId ?? null,
    retainedEarningsId: settings.defaultRetainedEarningsAccountId ?? null,
    control: {
      receivableId: settings.defaultAccountsReceivableId ?? null,
      customerAdvancesId: settings.defaultCustomerAdvancesAccountId ?? null,
      payableId: settings.defaultAccountsPayableId ?? null,
      inventoryId: settings.defaultInventoryId ?? null,
    },
  };
}
