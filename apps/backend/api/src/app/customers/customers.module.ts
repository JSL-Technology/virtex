import { PaymentTermsModule } from '../payment-terms/payment-terms.module';
import { CustomersDuplicatesSource } from './customers-duplicates.source';
import { CustomersCopilotTools } from './customers.copilot-tools';

import { Module } from '@nestjs/common';
import { CustomersDataTransferProvider } from './customers-data-transfer.provider';
import { CustomersService } from './customers.service';
import { CustomersController } from './customers.controller';
import { CustomersPublicController } from './public-api/customers.public.controller';
import { Customer } from './entities/customer.entity';
import { AuthModule } from '../auth/auth.module';
import { CustomerPayment } from './entities/customer-payment.entity';
import { CustomerPaymentLine } from './entities/customer-payment-line.entity';
import { CustomerPaymentsController } from './customer-payments.controller';
import { CustomerPaymentsService } from './customer-payments.service';
import { CurrenciesModule } from '../currencies/currencies.module';
import { CustomerContact } from './entities/customer-contact.entity';
import { CustomerAddress } from './entities/customer-address.entity';
import { CustomerGroup } from './entities/customer-group.entity';
import { CustomerGroupsController } from './customer-groups.controller';
import { CustomerGroupsService } from './customer-groups.service';
// The ageing report ties itself to the receivables control account in the general ledger.
import { ChartOfAccountsModule } from '../chart-of-accounts/chart-of-accounts.module';
// PeriodLockModule provides PeriodLockGuard and the AccountingPeriod/AccountPeriodLock
// repositories it needs — no need to register them here and claim ownership.
import { PeriodLockModule } from '../accounting/period-lock.module';
import { LocalizationProvisioningModule } from '../localization/localization-provisioning.module';

import { CustomerStatementsController } from './customer-statement.controller';
import { CustomerStatementService } from './customer-statement.service';
import { CustomersSearchSource } from './customers-search.source';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [
    PaymentTermsModule,
    CurrenciesModule,
    // Only entities this module owns.
    TenantDataModule.forFeature([
      Customer,
      CustomerPayment,
      CustomerPaymentLine,
      CustomerContact,
      CustomerAddress,
      CustomerGroup,
    ]),
    AuthModule,
    // Receipts post through contracts/ledger-posting (ARQ-02); the chart module stays for the
    // ageing's control-account balance.
    ChartOfAccountsModule,
    // AccountingPeriod/AccountPeriodLock owned by accounting; get the guard from its leaf module.
    PeriodLockModule,
    // The identity-document catalogue: customers' tax ids were stored with no type and no
    // validation at all, in a product whose purpose is fiscal compliance.
    LocalizationProvisioningModule,
    // Invoice and OrganizationSettings are read via DataSource.manager in CustomerPaymentsService.
  ],
  controllers: [
    CustomerStatementsController,
    CustomersController,
    CustomersPublicController,
    CustomerPaymentsController,
    CustomerGroupsController,
  ],
  providers: [
    // Makes this module searchable without the search knowing it (contracts/search).
    CustomersSearchSource,CustomersDuplicatesSource, CustomersCopilotTools, 
    CustomerStatementService,
    CustomersService,
    CustomersDataTransferProvider,
    CustomerPaymentsService,
    CustomerGroupsService,
    // PeriodLockGuard is provided by PeriodLockModule (imported above).
  ],
  // CustomerPaymentsService is exported so read-only consumers (e.g. the ageing report) can ask for
  // settlement figures through a contract instead of importing CustomerPaymentLine directly.
  exports: [CustomersService, CustomerPaymentsService],
})
export class CustomersModule {}