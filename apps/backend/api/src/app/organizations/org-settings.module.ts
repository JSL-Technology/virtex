import { Global, Module } from '@nestjs/common';
import { OrganizationSettings } from './entities/organization-settings.entity';
import { OrgSettingsService } from './services/org-settings.service';
import { TenantCurrencyPort } from '../i18n/ports/tenant-currency.port';
import { TenantCurrencyService } from './services/tenant-currency.service';
import { DomainSettingsProvisioning } from './provisioning/domain-settings.provisioning';
import { OrganizationProfileSettingsStore } from './services/organization-profile-settings.store';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/**
 * The organization's own settings row (ARQ-03): its books' currency, fiscal classification, mail
 * identity, brand and regional format. The sign-in policy is `auth`'s (`SecurityPolicyModule`) and
 * the FX policy the ledger's (`LedgerSettingsModule`); neither is bound here any more.
 */
@Global()
@Module({
  imports: [TenantDataModule.forFeature([OrganizationSettings])],
  providers: [
    OrgSettingsService,
    // The session's locale context asks for the tenant's books currency through this (QA A-12).
    { provide: TenantCurrencyPort, useClass: TenantCurrencyService },
    // The organization's share of «Configuración»: its fiscal classification (ARQ-03).
    OrganizationProfileSettingsStore,
    // A new company's row in every domain's settings, as a step of its fiscal package.
    DomainSettingsProvisioning,
  ],
  exports: [OrgSettingsService, TenantCurrencyPort],
})
export class OrgSettingsModule {}
