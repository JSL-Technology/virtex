import type { EntityManager } from 'typeorm';

/**
 * The structure of the account codes a new company writes its books with.
 *
 * It belongs to the chart of accounts and it is written with the company, in the transaction that
 * creates it: without it, the first account of the chart is refused and there is no company. Asked
 * for through here, whoever creates companies depends on this sentence and not on the inside of
 * Accounting (`verify:boundaries`), as with `ExchangeRates`.
 *
 * An abstract class so that it is its own injection token; `ChartOfAccountsModule` binds it.
 */
export abstract class AccountCodeStructure {
  /** Writes the one the country's chart of accounts is written in, unless the company has its own. */
  abstract establish(organizationId: string, countryCode: string, manager: EntityManager): Promise<unknown>;
}
