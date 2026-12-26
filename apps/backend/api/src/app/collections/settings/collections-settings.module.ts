import { Module } from '@nestjs/common';
import { CollectionsSettings } from './collections-settings.entity';
import { CollectionsSettingsService } from './collections-settings.service';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/** The domain's own settings table and its service (ARQ-03, ADR-0040). */
@Module({
  imports: [TenantDataModule.forFeature([CollectionsSettings])],
  providers: [CollectionsSettingsService],
  exports: [CollectionsSettingsService],
})
export class CollectionsSettingsModule {}
