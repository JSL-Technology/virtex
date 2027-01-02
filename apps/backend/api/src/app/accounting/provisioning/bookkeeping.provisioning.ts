import { Injectable, OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  ProvisionedTenant,
  TENANT_PROVISIONING_ORDER,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
  TenantProvisioningStep,
} from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import { TenantBookkeepingProvisioner } from './tenant-bookkeeping.provisioner';

/**
 * A new company's books — settings, ledger, journals, series, open periods — as the last step of
 * its fiscal package, after the chart whose account roles they are derived from (ARQ-01).
 *
 * `LocalizationService.applyFiscalPackage` used to call the provisioner, which made Configuration
 * import Accounting. Now Accounting registers its share and the phase runs it in order.
 */
@Injectable()
export class BookkeepingProvisioning implements TenantProvisioningStep, OnModuleInit {
  readonly stepName = 'accounting.bookkeeping';
  readonly phase = TenantProvisioningPhase.FISCAL_PACKAGE;
  readonly order = TENANT_PROVISIONING_ORDER.BOOKKEEPING;

  constructor(
    private readonly registry: TenantProvisioningRegistry,
    private readonly bookkeeping: TenantBookkeepingProvisioner,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async provision(tenant: ProvisionedTenant, manager: EntityManager): Promise<void> {
    await this.bookkeeping.provisionById(tenant.id, tenant.countryCode, manager);
  }
}
