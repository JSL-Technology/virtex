import { Module } from '@nestjs/common';
import { InvoicingSettings } from './invoicing-settings.entity';
import { InvoicingSettingsService } from './invoicing-settings.service';
import { TenantDataModule } from '../../shared/tenancy/tenant-data.module';

/** The domain's own settings table and its service (ARQ-03, ADR-0040). */
@Module({
  imports: [TenantDataModule.forFeature([InvoicingSettings])],
  providers: [InvoicingSettingsService],
  exports: [InvoicingSettingsService],
})
export class InvoicingSettingsModule {}
