import { Module } from '@nestjs/common';
import { ComplianceSettings } from './compliance-settings.entity';
import { ComplianceSettingsService } from './compliance-settings.service';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/** The domain's own settings table and its service (ARQ-03, ADR-0040). */
@Module({
  imports: [TenantDataModule.forFeature([ComplianceSettings])],
  providers: [ComplianceSettingsService],
  exports: [ComplianceSettingsService],
})
export class ComplianceSettingsModule {}
