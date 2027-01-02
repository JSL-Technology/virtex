
import { Module } from '@nestjs/common';
import { ConsolidationService } from './consolidation.service';
import { ConsolidationController } from './consolidation.controller';
import { Organization } from '../organizations/entities/organization.entity';
import { OrganizationSubsidiary } from '../organizations/entities/organization-subsidiary.entity';
import { FinancialReportingModule } from '../financial-reporting/financial-reporting.module';
import { AuthModule } from '../auth/auth.module';
import { ConsolidationMap } from './entities/consolidation-map.entity';


import { AccountDefaults } from '../chart-of-accounts/entities/account-defaults.entity';
import { CurrenciesModule } from '../currencies/currencies.module';
import { IntercompanyTransaction } from '../intercompany/entities/intercompany-transaction.entity';
import { ConsolidationMappingController } from './consolidation-mapping.controller';
import { ConsolidationMappingService } from './consolidation-mapping.service';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { ConsolidationRun } from './entities/consolidation-run.entity';
import { GroupScope } from '../shared/tenancy/group-scope';
import { ControlPlaneModule } from '../control-plane/control-plane.module';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';


@Module({
  imports: [
    TenantDataModule.forFeature([
      Organization,
      OrganizationSubsidiary,
      ConsolidationMap,

      // `Account` para que el mapeo pueda comprobar que cada cuenta nombrada pertenece a la
      // empresa que le corresponde. Sin esa comprobación, un miembro legítimo del grupo podía
      // apuntar `parentAccountId` a una cuenta de una tercera empresa.
      Account,

      AccountDefaults,
      IntercompanyTransaction,
      ConsolidationRun,
    ]),
    FinancialReportingModule,
    CurrenciesModule,
    AuthModule,
    // GroupScope keeps a group operation within one tenant.
    ControlPlaneModule,
  ],

  providers: [ConsolidationService, ConsolidationMappingService, GroupScope],
  controllers: [ConsolidationController, ConsolidationMappingController],
})
export class ConsolidationModule {}