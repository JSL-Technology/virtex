import { Module } from '@nestjs/common';
import { ProcurementSettings } from './procurement-settings.entity';
import { ProcurementSettingsService } from './procurement-settings.service';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/** The domain's own settings table and its service (ARQ-03, ADR-0040). */
@Module({
  imports: [TenantDataModule.forFeature([ProcurementSettings])],
  providers: [ProcurementSettingsService],
  exports: [ProcurementSettingsService],
})
export class ProcurementSettingsModule {}
