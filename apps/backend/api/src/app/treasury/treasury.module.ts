import { CashPositionProvider } from './cash-position.provider';
import { TreasuryCopilotTools } from './treasury.copilot-tools';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PublishedBanksProvider } from './published-banks.provider';
import { TreasuryService } from './treasury.service';
import { TreasuryController } from './treasury.controller';
import { BankTransfer } from './entities/bank-transfer.entity';
import { BankAccount } from './entities/bank-account.entity';
import { Bank } from './entities/bank.entity';
import { BanksService } from './banks.service';
import { PaymentMethod } from './entities/payment-method.entity';
import { PaymentMethodsService } from './payment-methods/payment-methods.service';
import { PaymentMethodsController } from './payment-methods/payment-methods.controller';
import { JournalEntriesModule } from '../journal-entries/journal-entries.module';
import { ChartOfAccountsModule } from '../chart-of-accounts/chart-of-accounts.module';
import { CurrenciesModule } from '../currencies/currencies.module';
import { AuthModule } from '../auth/auth.module';
import { PeriodLockModule } from '../accounting/period-lock.module';
import { AccountingModule } from '../accounting/accounting.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([BankTransfer, BankAccount, Bank, PaymentMethod]),
    JournalEntriesModule,
    ChartOfAccountsModule,
    CurrenciesModule,
    AuthModule,
    PeriodLockModule,
    AccountingModule,
  ],
  controllers: [TreasuryController, PaymentMethodsController],
  providers: [PublishedBanksProvider, TreasuryCopilotTools, CashPositionProvider, TreasuryService, BanksService, PaymentMethodsService],
  exports: [TreasuryService, BanksService, PaymentMethodsService],
})
export class TreasuryModule {}
