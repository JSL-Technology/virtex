import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  ProvisionedTenant,
  TENANT_PROVISIONING_ORDER,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
  TenantProvisioningStep,
} from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import { InternalServerError } from '../../i18n/localized.exception';
import { taxSchemeFor } from '../../markets';
import { TaxType } from '../../taxes/entities/tax.entity';
import { TaxesService } from '../../taxes/taxes.service';
import { countryToday } from '../../shared/fiscal-clock';

/**
 * A new company's consumption taxes, the first step of its fiscal package (ARQ-01).
 *
 * Moved out of `LocalizationService.applyFiscalPackage`, which also created the chart of accounts
 * and the books — the reason Configuration imported Accounting. Localization now sets up only what
 * is its own; the chart and the books are their owners' steps.
 *
 * `computation` is what goes into `taxes.type` — the column is an enum of Porcentaje/Fijo. The
 * regime (VAT, sales tax) is descriptive and deliberately not written there.
 */
@Injectable()
export class CountryTaxesProvisioning implements TenantProvisioningStep, OnModuleInit {
  readonly stepName = 'localization.country-taxes';
  readonly phase = TenantProvisioningPhase.FISCAL_PACKAGE;
  readonly order = TENANT_PROVISIONING_ORDER.COUNTRY_TAXES;

  private readonly logger = new Logger(CountryTaxesProvisioning.name);

  constructor(
    private readonly registry: TenantProvisioningRegistry,
    private readonly taxes: TaxesService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async provision(tenant: ProvisionedTenant, manager: EntityManager): Promise<void> {
    const countryCode = tenant.countryCode;
    const scheme = taxSchemeFor(countryCode);
    if (!scheme) {
      throw new InternalServerError('localization.no_tax_scheme_defined_country_code', { countryCode });
    }

    if (scheme.configurationRequired) {
      // Not an error: these are the markets whose tax base is sub-national or regime-dependent, so
      // there is no correct national rate to seed. The tenant configures it during onboarding.
      this.logger.log(`${countryCode} requiere configuración de impuestos por parte del contribuyente: ${scheme.configurationNote}`);
      return;
    }

    // Each seeded rate is dated from the statutory period it mirrors (audit 2026-11-07, LOC-06), so
    // the tenant's catalogue never validates a document dated before the rate existed. The table
    // and the scheme agree on the current rates — `statutory-tax-rates.spec.ts` asserts it. Today is
    // the country's: a rate that changes on the 1st is the new one from that country's midnight.
    const today = countryToday(countryCode);
    const statutory: Array<{ rate: string; effective_from: string; effective_to: string | null }> = await manager.query(
      `SELECT "rate", to_char("effective_from", 'YYYY-MM-DD') AS effective_from,
              to_char("effective_to", 'YYYY-MM-DD') AS effective_to
         FROM "statutory_tax_rates"
        WHERE "country_code" = $1 AND "effective_from" <= $2::date AND ("effective_to" IS NULL OR "effective_to" >= $2::date)`,
      [countryCode.toUpperCase(), today],
    );
    for (const tax of scheme.taxes) {
      const period = statutory.find((row) => Number(row.rate) === tax.rate);
      await this.taxes.create(
        {
          name: tax.name,
          rate: tax.rate,
          type: tax.computation === 'FIXED' ? TaxType.FIXED : TaxType.PERCENTAGE,
          countryCode,
          effectiveFrom: period?.effective_from,
          effectiveTo: period?.effective_to ?? undefined,
        },
        tenant.id,
        manager,
      );
    }
  }
}
