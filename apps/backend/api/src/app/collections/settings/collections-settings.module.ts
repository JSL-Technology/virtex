import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CollectionsSettings } from './collections-settings.entity';
import { CollectionsSettingsService } from './collections-settings.service';

/** The domain's own settings table and its service (ARQ-03, ADR-0038). */
@Module({
  imports: [TypeOrmModule.forFeature([CollectionsSettings])],
  providers: [CollectionsSettingsService],
  exports: [CollectionsSettingsService],
})
export class CollectionsSettingsModule {}
