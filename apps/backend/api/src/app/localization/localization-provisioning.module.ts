import { Module } from '@nestjs/common';
import { FiscalRegion } from './entities/fiscal-region.entity';
import { CoaTemplate } from './entities/coa-template.entity';
import { TaxTemplate } from './entities/tax-template.entity';
import { LocalizationTemplate } from './entities/localization-template.entity';
import { TaxGroup } from './entities/tax-group.entity';
import { LocalizationService } from './services/localization.service';
import { TaxIdRegistryPort } from './contracts/tax-id.contract';
import { PartyDocumentResolver } from './contracts/identity-document-catalogue.contract';
import { IdentityDocumentService } from './services/identity-document.service';
import { TaxScheme } from './entities/tax-scheme.entity';
import { FiscalDocumentTypeDefinition } from './entities/fiscal-document-type-definition.entity';
import { IdentityDocumentType } from './entities/identity-document-type.entity';
import { EInvoiceProviderConfig } from './entities/einvoice-provider-config.entity';
import { TaxJurisdiction } from './fiscal/entities/tax-jurisdiction.entity';
import { TenantWithholdingRegime } from './fiscal/entities/tenant-withholding-regime.entity';
import { TaxesModule } from '../taxes/taxes.module';
import { SharedModule } from '../shared/shared.module';
import { HttpModule } from '@nestjs/axios';
import { DominicanTaxIdRegistry } from './drivers/do/tax-id-registry';
import { TaxIdRegistryRegistry } from './drivers/tax-id-registry-lookup';
import { TenantJurisdictionProvider } from './fiscal/tax-determination/tenant-jurisdiction.provider';
import { TaxDeterminationService } from './fiscal/tax-determination/tax-determination.service';
import { CountryTaxesProvisioning } from './provisioning/country-taxes.provisioning';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/**
 * The localization services other modules reuse — the fiscal catalogue, the tax-id registries, tax
 * determination — and localization's share of setting up a company: its consumption taxes
 * (`CountryTaxesProvisioning`, a step of `contracts/tenant-provisioning`).
 *
 * It used to export `LocalizationProvisioningPort`, through which `OrganizationsService` applied a
 * whole fiscal package — taxes, chart of accounts and books — so it imported the chart of accounts
 * and accounting, and Identity imported it: Identity → Configuration → Accounting, against the
 * module order (ARQ-01). Each owner now registers its own step, and nothing here imports a higher
 * module for provisioning.
 */
@Module({
  imports: [
    TenantDataModule.forFeature([
      FiscalRegion,
      TaxScheme,
      LocalizationTemplate,
      CoaTemplate,
      TaxTemplate,
      TaxGroup,
      FiscalDocumentTypeDefinition,
      IdentityDocumentType,
      EInvoiceProviderConfig,
      TaxJurisdiction,
      TenantWithholdingRegime,
    ]),
    TaxesModule,
    SharedModule,
    HttpModule,
  ],
  providers: [
    LocalizationService,
    IdentityDocumentService,
    // The only file that may name a market's registry driver: it is what assembles them, as
    // `einvoicing.module.ts` assembles the regime adapters (docs/ARQUITECTURA_MERCADOS.md §2.11).
    DominicanTaxIdRegistry,
    { provide: TaxIdRegistryRegistry, useFactory: (...drivers: DominicanTaxIdRegistry[]) => new TaxIdRegistryRegistry(drivers), inject: [DominicanTaxIdRegistry] },
    TenantJurisdictionProvider,
    TaxDeterminationService,
    // A new company's taxes: its share of the fiscal package (contracts/tenant-provisioning).
    CountryTaxesProvisioning,
    { provide: TaxIdRegistryPort, useExisting: LocalizationService },
    { provide: PartyDocumentResolver, useExisting: IdentityDocumentService },
  ],
  exports: [
    TaxIdRegistryPort,
    PartyDocumentResolver,
    LocalizationService,
    TaxDeterminationService,
    IdentityDocumentService,
  ],
})
export class LocalizationProvisioningModule {}
