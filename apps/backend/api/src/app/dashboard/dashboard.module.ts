import { DashboardCopilotTools } from './dashboard.copilot-tools';

import { Module } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { DashboardChartsService } from './dashboard-charts.service';
import { HeadlineFiguresService } from './headline-figures.service';
import { DashboardController } from './dashboard.controller';
import { ChartOfAccountsModule } from '../chart-of-accounts/chart-of-accounts.module';
import { AuthModule } from '../auth/auth.module';
import { CacheModule } from '@nestjs/cache-manager';
import { FinancialReportingModule } from '../financial-reporting/financial-reporting.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Organization } from '../organizations/entities/organization.entity';
import { SalesFiguresModule } from '../sales-figures/sales-figures.module';

@Module({
  imports: [
    CacheModule.register(),
    AuthModule,
    ChartOfAccountsModule,
    FinancialReportingModule,
    SalesFiguresModule,
    TypeOrmModule.forFeature([Organization]),
  ],

  controllers: [DashboardController],
  providers: [DashboardCopilotTools, DashboardService, DashboardChartsService, HeadlineFiguresService],
  // The home page shows, to each person, the figures of the documents they may read.
  exports: [HeadlineFiguresService],
})
export class DashboardModule {}
