import { ChartOfAccountsDataTransferProvider } from './chart-of-accounts-data-transfer.provider';

import { Module, forwardRef } from '@nestjs/common';
import { JournalEntriesModule } from '../journal-entries/journal-entries.module';
import { BullModule } from '@nestjs/bullmq';
import { Account } from './entities/account.entity';
import { ChartOfAccountsService } from './chart-of-accounts.service';
import { ChartOfAccountsController } from './chart-of-accounts.controller';
import { AccountHistoryController } from './account-history.controller';
import { AccountSegment } from './entities/account-segment.entity';
import { AuditModule } from '../audit/audit.module';
import { AccountHistory } from './entities/account-history.entity';
import { AccountSegmentDefinition } from './entities/account-segment-definition.entity';
import { AccountSegmentsService } from './account-segments.service';
import { AccountSegmentsController } from './account-segments.controller';
import { AccountJobsProcessor } from './account-jobs.processor';
import { WebsocketsModule } from '../websockets/websockets.module';
import { AccountHierarchyVersion } from './entities/account-hierarchy-version.entity';
import { AccountBalancesService } from './account-balances.service';
import { AccountStructureProvisioning, CountryChartProvisioning } from './provisioning/chart-of-accounts.provisioning';
import { AccountDeterminationService } from './services/account-determination.service';
import { AccountDefaults } from './entities/account-defaults.entity';
import { AccountDefaultsService } from './services/account-defaults.service';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [
    // Only entities this module owns.
    TenantDataModule.forFeature([
      Account,
      AccountSegment,
      AccountHistory,
      AccountSegmentDefinition,
      AccountHierarchyVersion,
      // The company's default accounts (ARQ-03): the chart owns them, not Identity.
      AccountDefaults,
    ]),
    BullModule.registerQueue({ name: 'account-jobs' }),
    AuditModule,
    // JournalQueryService (from JournalEntriesModule) replaces the direct JournalEntryLine
    // repository that used to live here. JournalEntries imports ChartOfAccounts back for
    // account-id resolution during posting: the one cycle inside Accounting, so this side keeps
    // the `forwardRef` (checked against `verify:boot`; ADR-0035).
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
    AccountDefaultsService,
    AccountBalancesService,
    AccountSegmentsService,
    AccountJobsProcessor,
    // «Exportar» in the chart of accounts (QA A-13).
    ChartOfAccountsDataTransferProvider,
    // The chart's share of setting up a company: its code structure and its opening chart
    // (contracts/tenant-provisioning).
    AccountStructureProvisioning,
    CountryChartProvisioning,
    // Which account a subledger posts a concept to: one rule for all of them
    // (contracts/accounting/account-determination, ARQ-02).
    AccountDeterminationService,
  ],
  exports: [ChartOfAccountsService, AccountBalancesService, AccountSegmentsService, AccountDefaultsService],
})
export class ChartOfAccountsModule {}