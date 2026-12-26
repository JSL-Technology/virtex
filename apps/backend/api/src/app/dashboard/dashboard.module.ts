import { DashboardCopilotTools } from './dashboard.copilot-tools';

import { Module } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { DashboardChartsService } from './dashboard-charts.service';
import { DashboardController } from './dashboard.controller';
import { ChartOfAccountsModule } from '../chart-of-accounts/chart-of-accounts.module';
import { InventoryModule } from '../inventory/inventory.module';
import { AuthModule } from '../auth/auth.module';
import { CacheModule } from '@nestjs/cache-manager';
import { FinancialReportingModule } from '../financial-reporting/financial-reporting.module';
import { Organization } from '../organizations/entities/organization.entity';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

@Module({
  imports: [
    CacheModule.register(),
    AuthModule,
    ChartOfAccountsModule,
    InventoryModule,
    FinancialReportingModule,
    TenantDataModule.forFeature([Organization]),
  ],

  controllers: [DashboardController],
  providers: [DashboardCopilotTools, DashboardService, DashboardChartsService],
    exports: [DashboardService],
})
export class DashboardModule {}