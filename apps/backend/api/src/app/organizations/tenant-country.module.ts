import { Global, Module } from '@nestjs/common';
import { Organization } from './entities/organization.entity';
import { TenantCountryResolver } from './contracts/tenant-country.resolver';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/**
 * "What country is this tenant in?", answered in one place for every module.
 *
 * Global on purpose: it was being answered separately — and twice with a hardcoded 'DO' — by
 * payroll, HCM, sales and purchasing. It lived in `SharedModule`, which is platform and therefore
 * had to import Identity's `Organization` to answer it: one of the edges that closed the
 * platform ↔ identity cycle (ARQ-01). The question is about an organization, so Identity answers it.
 */
@Global()
@Module({
  imports: [TenantDataModule.forFeature([Organization])],
  providers: [TenantCountryResolver],
  exports: [TenantCountryResolver],
})
export class TenantCountryModule {}
