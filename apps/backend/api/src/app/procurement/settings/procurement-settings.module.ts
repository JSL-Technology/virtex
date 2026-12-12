import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProcurementSettings } from './procurement-settings.entity';
import { ProcurementSettingsService } from './procurement-settings.service';

/** The domain's own settings table and its service (ARQ-03, ADR-0038). */
@Module({
  imports: [TypeOrmModule.forFeature([ProcurementSettings])],
  providers: [ProcurementSettingsService],
  exports: [ProcurementSettingsService],
})
export class ProcurementSettingsModule {}
