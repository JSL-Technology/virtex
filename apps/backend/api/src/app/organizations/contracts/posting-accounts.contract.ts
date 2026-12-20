import { EntityManager } from 'typeorm';
import { OrganizationSettings } from '../entities/organization-settings.entity';

/** The company's default posting accounts, as a module that posts a subledger needs them. */
export interface OrganizationPostingAccounts {
  baseCurrency: string | null;
  cashId: string | null;
  bankId: string | null;
  salesRevenueId: string | null;
  serviceRevenueId: string | null;
  salesTaxId: string | null;
  /** Discounts granted on sales (`AccountRole.SALES_DISCOUNTS`): revenue's contra account. */
  salesDiscountsId: string | null;
  costOfGoodsSoldId: string | null;
  inventoryId: string | null;
  /** A till's cash over or short (`AccountRole.CASH_OVER_SHORT`). */
  cashOverShortId: string | null;
}

/**
 * Read inside the caller's transaction. Reading the settings row from another module coupled it to
 * the row's layout; this names only what a posting asks for.
 */
export async function organizationPostingAccounts(
  manager: EntityManager,
  organizationId: string,
): Promise<OrganizationPostingAccounts | null> {
  const settings = await manager.findOne(OrganizationSettings, { where: { organizationId } });
  if (!settings) return null;
  return {
    baseCurrency: settings.baseCurrency ?? null,
    cashId: settings.defaultCashId ?? null,
    bankId: settings.defaultBankId ?? null,
    salesRevenueId: settings.defaultSalesRevenueId ?? null,
    serviceRevenueId: settings.defaultServiceRevenueId ?? null,
    salesTaxId: settings.defaultSalesTaxId ?? null,
    salesDiscountsId: settings.defaultSalesDiscountsId ?? null,
    costOfGoodsSoldId: settings.defaultCostOfGoodsSoldId ?? null,
    inventoryId: settings.defaultInventoryId ?? null,
    cashOverShortId: settings.defaultCashOverShortAccountId ?? null,
  };
}

/** What a cashier may do at the company's tills without a supervisor. */
export interface OrganizationTillPolicy {
  /** The largest cash over or short a cashier closes; null: any they explain. */
  cashVarianceApprovalThreshold: number | null;
  /** The largest discount a cashier grants on a line, in basis points of its amount; 0: none. */
  cashierDiscountLimitBps: number;
  /** Whether the drawer is counted by denomination at opening and closing (V5). */
  requireCashCountByDenomination: boolean;
}

/** Read inside the caller's transaction, like the accounts. */
export async function organizationTillPolicy(manager: EntityManager, organizationId: string): Promise<OrganizationTillPolicy> {
  const settings = await manager.findOne(OrganizationSettings, {
    where: { organizationId },
    select: { organizationId: true, posCashVarianceApprovalThreshold: true, posCashierDiscountLimitBps: true, posRequireCashCountByDenomination: true },
  });
  const threshold = settings?.posCashVarianceApprovalThreshold;
  return {
    cashVarianceApprovalThreshold: threshold === null || threshold === undefined ? null : Number(threshold),
    // A company without settings gives a cashier no discount of their own, as the column's default.
    cashierDiscountLimitBps: Number(settings?.posCashierDiscountLimitBps ?? 0),
    requireCashCountByDenomination: settings?.posRequireCashCountByDenomination === true,
  };
}
