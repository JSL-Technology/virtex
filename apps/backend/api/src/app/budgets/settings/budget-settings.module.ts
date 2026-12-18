import { Module } from '@nestjs/common';
import { BudgetSettings } from './budget-settings.entity';
import { BudgetSettingsService } from './budget-settings.service';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/** The domain's own settings table and its service (ARQ-03, ADR-0038). */
@Module({
  imports: [TenantDataModule.forFeature([BudgetSettings])],
  providers: [BudgetSettingsService],
  exports: [BudgetSettingsService],
})
export class BudgetSettingsModule {}
