import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { I18nService } from '../../i18n/i18n.service';
import { LedgerPostingRegistry } from '../../contracts/ledger-posting/ledger-posting.contract';
import { AccountDeterminationRegistry } from '../../contracts/accounting/account-determination.contract';
import { AccountDeterminationService } from '../../chart-of-accounts/services/account-determination.service';
import { AccountingPostingPort } from '../accounting-posting.port';
import { Journal } from '../entities/journal.entity';
import { LedgerNarrativeService } from '../ledger-narrative.service';
import { LedgerPostingGatewayImpl } from '../ledger-posting.gateway';
import { JournalLookupService } from '../services/journal-lookup.service';

/**
 * The ledger-posting contract as the application wires it, for a spec that builds a subledger by
 * hand: the registry with accounting's real gateway behind it, over the real posting engine the spec
 * already has. A subledger moved onto the contract (ARQ-02) is then tested against the same entries
 * it posted before — a stub here would let a spec agree with a gateway the product does not run.
 */
export function ledgerPostingFor(db: TenantUnitOfWork, posting: AccountingPostingPort): LedgerPostingRegistry {
  const registry = new LedgerPostingRegistry();
  new LedgerPostingGatewayImpl(
    registry,
    posting,
    new LedgerNarrativeService(new I18nService()),
    new JournalLookupService(db.getRepository(Journal)),
  ).onModuleInit();
  return registry;
}

/** Account determination as the application wires it: the settings column, else the chart's role. */
export function accountDeterminationFor(): AccountDeterminationRegistry {
  const registry = new AccountDeterminationRegistry();
  new AccountDeterminationService(registry).onModuleInit();
  return registry;
}
