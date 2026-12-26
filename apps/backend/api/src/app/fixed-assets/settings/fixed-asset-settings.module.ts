import { Module } from '@nestjs/common';
import { FixedAssetSettings } from './fixed-asset-settings.entity';
import { FixedAssetSettingsService } from './fixed-asset-settings.service';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/** The domain's own settings table and its service (ARQ-03, ADR-0040). */
@Module({
  imports: [TenantDataModule.forFeature([FixedAssetSettings])],
  providers: [FixedAssetSettingsService],
  exports: [FixedAssetSettingsService],
})
export class FixedAssetSettingsModule {}
