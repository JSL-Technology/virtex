
import { Module } from '@nestjs/common';
import { BudgetSettingsModule } from './settings/budget-settings.module';
import { BudgetsService } from './budgets.service';
import { BudgetsController } from './budgets.controller';
import { Budget } from './entities/budget.entity';
import { BudgetLine } from './entities/budget-line.entity';
import { BudgetControlService } from './budget-control.service';
import { JournalEntryLine } from '../journal-entries/entities/journal-entry-line.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [
    // The domain's own settings (ARQ-03).
    BudgetSettingsModule,
    TenantDataModule.forFeature([
      Budget,
      BudgetLine,
      JournalEntryLine,
      // The budget is compared against one book's valuations, not against `line.debit`.
      Ledger,
    ]),
  ],
  controllers: [BudgetsController],
  // Budget control is reached through `BudgetControlRegistry` (contracts), which the service joins
  // when it starts: the journal and accounts payable no longer import this module.
  providers: [BudgetsService, BudgetControlService],
})
export class BudgetsModule {}