import { Global, Module } from '@nestjs/common';
import { FiscalRegionDirectory } from '../contracts/tenant-provisioning/tenant-provisioning.contract';
import { FiscalRegion } from './entities/fiscal-region.entity';
import { FiscalRegionDirectoryService } from './services/fiscal-region-directory.service';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/**
 * Binds {@link FiscalRegionDirectory} for the whole application (ARQ-01).
 *
 * Global and small on purpose: Identity (`organizations`, the signup) asks which region a country
 * is registered under, and may not import localization to do it. The port is the seam; this module
 * is the one place it is bound, the way `OrgSettingsModule` binds the ports platform modules ask.
 */
@Global()
@Module({
  imports: [TenantDataModule.forFeature([FiscalRegion])],
  providers: [FiscalRegionDirectoryService, { provide: FiscalRegionDirectory, useExisting: FiscalRegionDirectoryService }],
  exports: [FiscalRegionDirectory],
})
export class FiscalRegionDirectoryModule {}
