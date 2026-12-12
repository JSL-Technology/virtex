import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FixedAssetSettings } from './fixed-asset-settings.entity';
import { FixedAssetSettingsService } from './fixed-asset-settings.service';

/** The domain's own settings table and its service (ARQ-03, ADR-0038). */
@Module({
  imports: [TypeOrmModule.forFeature([FixedAssetSettings])],
  providers: [FixedAssetSettingsService],
  exports: [FixedAssetSettingsService],
})
export class FixedAssetSettingsModule {}
