import { Injectable, OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import {
  ProvisionedTenant,
  TENANT_PROVISIONING_ORDER,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
  TenantProvisioningStep,
} from '../../contracts/tenant-provisioning/tenant-provisioning.contract';

/**
 * A new company's settings in every domain that keeps some (ARQ-03, ADR-0040), each row with the
 * defaults its schema declares, in the transaction that makes the company able to operate.
 *
 * Each domain keeps its settings in a table of its own and reads «the company's row, or the
 * defaults». A company with no row reads the same values as one with the defaults on file, except
 * for a reader that must tell «not written» from «the default» — the returns engine, which owes no
 * filing it cannot be sure of (`organizationEmissionMode`). So the company gets every row here, as
 * it gets its books and its terms: the registry asks each domain's store to open its own, and
 * Identity never learns their tables.
 *
 * After the books step: the organization's own settings, with its books' currency, are written
 * there.
 */
@Injectable()
export class DomainSettingsProvisioning implements TenantProvisioningStep, OnModuleInit {
  readonly stepName = 'settings.domains';
  readonly phase = TenantProvisioningPhase.FISCAL_PACKAGE;
  readonly order = TENANT_PROVISIONING_ORDER.DOMAIN_SETTINGS;

  constructor(
    private readonly registry: TenantProvisioningRegistry,
    private readonly settings: DomainSettingsRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async provision(tenant: ProvisionedTenant, manager: EntityManager): Promise<void> {
    await this.settings.openAll(manager, tenant.id);
  }
}
