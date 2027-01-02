import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  ProvisionedTenant,
  TENANT_PROVISIONING_ORDER,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
  TenantProvisioningStep,
} from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import { STATUTORY_PLAN_REQUIRED, coaSegmentsFor, requiresStatutoryPlanImport } from '../../markets';
import { AccountSegmentsService } from '../account-segments.service';
import { ChartOfAccountsService } from '../chart-of-accounts.service';
import { AccountTemplateDto } from '../templates/account-template';
import { buildCountryCoaTemplate } from '../templates/coa-builder';
import { organizationBooksLanguage } from '../../organizations/contracts/books-language.contract';

/**
 * A new company's account-code structure, in the transaction that creates it (ARQ-01).
 *
 * Derived from the country — `coaSegmentsFor` is declared beside the country's chart template —
 * rather than a fixed default no template could satisfy. `OrganizationsService.create` used to call
 * `AccountSegmentsService` itself; now it runs the `STRUCTURE` phase and this answers it.
 */
@Injectable()
export class AccountStructureProvisioning implements TenantProvisioningStep, OnModuleInit {
  readonly stepName = 'chart-of-accounts.structure';
  readonly phase = TenantProvisioningPhase.STRUCTURE;
  readonly order = TENANT_PROVISIONING_ORDER.ACCOUNT_STRUCTURE;

  constructor(
    private readonly registry: TenantProvisioningRegistry,
    private readonly segments: AccountSegmentsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async provision(tenant: ProvisionedTenant, manager: EntityManager): Promise<void> {
    await this.segments.initializeDefault(tenant.id, manager, coaSegmentsFor(tenant.countryCode));
  }
}

/**
 * A new company's opening chart of accounts, in the market's books language (ARQ-01).
 *
 * Moved from `LocalizationService.applyFiscalPackage`, which made Configuration import the chart of
 * accounts. Every account goes through `ChartOfAccountsService.create`, the same rules as the form.
 */
@Injectable()
export class CountryChartProvisioning implements TenantProvisioningStep, OnModuleInit {
  readonly stepName = 'chart-of-accounts.country-chart';
  readonly phase = TenantProvisioningPhase.FISCAL_PACKAGE;
  readonly order = TENANT_PROVISIONING_ORDER.CHART_OF_ACCOUNTS;

  private readonly logger = new Logger(CountryChartProvisioning.name);

  constructor(
    private readonly registry: TenantProvisioningRegistry,
    private readonly accounts: ChartOfAccountsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async provision(tenant: ProvisionedTenant, manager: EntityManager): Promise<void> {
    const countryCode = tenant.countryCode;
    if (requiresStatutoryPlanImport(countryCode)) {
      this.logger.log(`${countryCode}: ${STATUTORY_PLAN_REQUIRED[countryCode]} Se aplica el plan base NIIF entretanto.`);
    }
    const created = new Map<string, string>();
    // In the company's books language, which it stated when it was created: the name of each
    // account is stored under it (`ChartOfAccountsService.create`), so a template in the market's
    // language would file Spanish names as English for a Dominican company keeping English books.
    const booksLanguage = await organizationBooksLanguage(manager, tenant.id);
    for (const account of buildCountryCoaTemplate(countryCode, booksLanguage)) {
      await this.createFromTemplate(account, tenant.id, null, manager, created);
    }
  }

  private async createFromTemplate(
    template: AccountTemplateDto,
    organizationId: string,
    parentId: string | null,
    manager: EntityManager,
    created: Map<string, string>,
  ): Promise<void> {
    const { children, restatementAccountCode, ...dto } = template;
    // An account whose inflation restatement goes to one of its own (capital → «Ajuste de capital»)
    // names it: the template lists the target first, so it exists by now.
    const inflationAdjustmentAccountId = restatementAccountCode ? created.get(restatementAccountCode) : undefined;

    const account = await this.accounts.create(
      { ...dto, ...(inflationAdjustmentAccountId ? { inflationAdjustmentAccountId } : {}), parentId },
      organizationId,
      manager,
    );
    created.set(account.code, account.id);

    for (const child of children ?? []) {
      await this.createFromTemplate(child, organizationId, account.id, manager, created);
    }
  }
}
