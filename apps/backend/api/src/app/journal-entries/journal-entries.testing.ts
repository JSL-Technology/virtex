import { EventEmitter2 } from '@nestjs/event-emitter';
import type { DataSource } from 'typeorm';
import { BudgetControlRegistry } from '../contracts/budget-control/budget-control.contract';
import type { BusinessEvents } from '../contracts/business-events/business-events.publisher';
import { LedgerPostingRegistry } from '../contracts/ledger-posting/ledger-posting.contract';
import type { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { testExchangeRateResolver } from '../currencies/exchange-rate-resolver.testing';
import { I18nService } from '../i18n/i18n.service';
import { afterCommitOf } from '../shared/after-commit/after-commit.testing';
import type { AccountingPostingPort, DocumentPostingContext } from './accounting-posting.port';
import { Journal } from './entities/journal.entity';
import { JournalEntriesService } from './journal-entries.service';
import { JournalEntryNumberingService } from './journal-entry-numbering.service';
import { LedgerNarrativeService } from './ledger-narrative.service';
import { LedgerPostingGatewayImpl } from './ledger-posting.gateway';
import { JournalLookupService } from './services/journal-lookup.service';

type Parts = ConstructorParameters<typeof JournalEntriesService>;
type WorkflowsService = Parts[1];
type SaasService = Parts[2];
type AuditTrailService = Parts[4];

/** What a suite replaces of the ledger service. Everything it leaves out is as below. */
export interface LedgerServiceParts {
  /** By default no policy asks for approval. */
  workflows?: Pick<WorkflowsService, 'startApprovalProcess' | 'announcePending' | 'cancelPending'>;
  /** By default no plan limits the number of entries. */
  saas?: Pick<SaasService, 'enforceLimit'>;
  /** By default nothing is recorded. */
  audit?: Pick<AuditTrailService, 'recordWithManager'>;
  rates?: ExchangeRates;
  numbering?: JournalEntryNumberingService;
  narrative?: LedgerNarrativeService;
  /** By default the events are published nowhere. */
  events?: BusinessEvents;
  /** By default no budget control is registered, so nothing is refused for its budget. */
  budgetControl?: BudgetControlRegistry;
}

/**
 * The ledger service as the application builds it, on a real database and with the outside replaced:
 * one place that knows its parts, instead of one copy in each of the suites that post entries.
 */
export function ledgerServiceFor(dataSource: DataSource, parts: LedgerServiceParts = {}): JournalEntriesService {
  return new JournalEntriesService(
    dataSource,
    (parts.workflows ?? {
      startApprovalProcess: async () => null,
      announcePending: async () => undefined,
      cancelPending: async () => undefined,
    }) as WorkflowsService,
    (parts.saas ?? { enforceLimit: async () => undefined }) as SaasService,
    parts.numbering ?? new JournalEntryNumberingService(),
    (parts.audit ?? { recordWithManager: async () => undefined }) as AuditTrailService,
    parts.rates ?? testExchangeRateResolver(dataSource),
    parts.narrative ?? new LedgerNarrativeService(new I18nService()),
    afterCommitOf(dataSource),
    parts.events ?? { publish: async () => undefined },
    parts.budgetControl ?? new BudgetControlRegistry(afterCommitOf(dataSource), new EventEmitter2()),
  );
}

/** The context of an entry a suite posts as some module would, when which module does not matter. */
export function testPosting(actorUserId: string | null = null, systemReason = 'test'): DocumentPostingContext {
  return { actorUserId, systemReason, source: { type: 'BANK_ACCOUNT', id: '00000000-0000-4000-8000-00000000d0c5' } };
}

/** The ledger-posting contract, answered by a ledger service of these suites as accounting answers it. */
export function ledgerRegistryFor(dataSource: DataSource, posting: AccountingPostingPort): LedgerPostingRegistry {
  const registry = new LedgerPostingRegistry();
  const lookup = new JournalLookupService(dataSource.getRepository(Journal));
  new LedgerPostingGatewayImpl(registry, posting, new LedgerNarrativeService(new I18nService()), lookup).onModuleInit();
  return registry;
}
