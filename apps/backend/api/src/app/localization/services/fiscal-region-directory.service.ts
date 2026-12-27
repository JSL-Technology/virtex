import { Injectable } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { FiscalRegionDirectory } from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import { FiscalRegion } from '../entities/fiscal-region.entity';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Answers Identity's {@link FiscalRegionDirectory} from the `fiscal_regions` catalogue (ARQ-01).
 *
 * `fiscal_regions` is a global catalogue, seeded from the market packages at boot
 * (`LocalizationService.seedFiscalRegions`), so it is read without a tenant.
 */
@Injectable()
export class FiscalRegionDirectoryService extends FiscalRegionDirectory {
  constructor(@InjectTenantRepository(FiscalRegion) private readonly regions: Repository<FiscalRegion>) {
    super();
  }

  async registers(countryCode: string): Promise<boolean> {
    // tenant-scope-guard-allow: `fiscal_regions` es catálogo global de regiones fiscales.
    return this.regions.exists({ where: { countryCode: countryCode.toUpperCase() } });
  }
}
