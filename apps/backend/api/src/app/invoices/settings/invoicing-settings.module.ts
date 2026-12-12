import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InvoicingSettings } from './invoicing-settings.entity';
import { InvoicingSettingsService } from './invoicing-settings.service';

/** The domain's own settings table and its service (ARQ-03, ADR-0038). */
@Module({
  imports: [TypeOrmModule.forFeature([InvoicingSettings])],
  providers: [InvoicingSettingsService],
  exports: [InvoicingSettingsService],
})
export class InvoicingSettingsModule {}
