import { ChartOfAccountsDataTransferProvider } from './chart-of-accounts-data-transfer.provider';

import { Module, forwardRef } from '@nestjs/common';
import { JournalEntriesModule } from '../journal-entries/journal-entries.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { Account } from './entities/account.entity';
import { AccountChoicesService } from './account-choices.service';
import { ChartOfAccountsService } from './chart-of-accounts.service';
import { ChartOfAccountsController } from './chart-of-accounts.controller';
import { AccountHistoryController } from './account-history.controller';
import { AccountSegment } from './entities/account-segment.entity';
import { AuditModule } from '../audit/audit.module';
import { AccountHistory } from './entities/account-history.entity';
import { AccountSegmentDefinition } from './entities/account-segment-definition.entity';
import { AccountCodeStructure } from '../contracts/accounting/account-code-structure.contract';
import { AccountSegmentsService } from './account-segments.service';
import { AccountSegmentsController } from './account-segments.controller';
import { AccountJobsProcessor } from './account-jobs.processor';
import { WebsocketsModule } from '../websockets/websockets.module';
import { AccountHierarchyVersion } from './entities/account-hierarchy-version.entity';
import { AccountBalancesService } from './account-balances.service';

@Module({
  imports: [
    // Only entities this module owns.
    TypeOrmModule.forFeature([
      Account,
      AccountSegment,
      AccountHistory,
      AccountSegmentDefinition,
      AccountHierarchyVersion,
    ]),
    BullModule.registerQueue({ name: 'account-jobs' }),
    forwardRef(() => AuditModule),
    // JournalQueryService (from JournalEntriesModule) replaces the direct JournalEntryLine
    // repository that used to live here. The forwardRef is symmetric: JournalEntries already
    // imports ChartOfAccounts via forwardRef for account-id resolution during posting.
    forwardRef(() => JournalEntriesModule),
    WebsocketsModule,
  ],
  controllers: [
    ChartOfAccountsController,
    AccountSegmentsController,
    // `GET /chart-of-accounts/:accountId/history` — the audit trail of an account's moves through
    // the hierarchy. The controller existed, declared its permission and was in no module, so the
    // route did not exist.
    AccountHistoryController,
  ],
  providers: [
    ChartOfAccountsService,
    AccountChoicesService,
    AccountBalancesService,
    AccountSegmentsService,
    { provide: AccountCodeStructure, useExisting: AccountSegmentsService },
    AccountJobsProcessor,
    // «Exportar» in the chart of accounts (QA A-13).
    ChartOfAccountsDataTransferProvider,
  ],
  exports: [ChartOfAccountsService, AccountBalancesService, AccountCodeStructure],
})
export class ChartOfAccountsModule {}