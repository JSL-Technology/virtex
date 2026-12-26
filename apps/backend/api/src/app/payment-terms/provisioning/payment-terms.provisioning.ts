import { Injectable, OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  ProvisionedTenant,
  TENANT_PROVISIONING_ORDER,
  TenantProvisioningPhase,
  TenantProvisioningRegistry,
  TenantProvisioningStep,
} from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import { I18nService } from '../../i18n/i18n.service';
import { provisionedBooksLanguage } from '../../organizations/contracts/books-language.contract';
import { PaymentTermsService } from '../payment-terms.service';

/**
 * A new company's standard payment terms (ARQ-11), in the transaction that makes it able to operate.
 *
 * They used to be seeded by a listener of `organization.created`. That event is emitted as soon as
 * the company row is saved, and a signup saves it in a transaction that is still open: the listener
 * ran on a connection of its own, did not find the company yet, and returned without seeding — a
 * company signed up with no payment term, and nothing said so. A listener that ran later and failed
 * only logged it. As a step of the fiscal package the terms are written with the company's books, on
 * the same transaction: a company has its terms or is not created (TenantProvisioningRegistry).
 */
@Injectable()
export class PaymentTermsProvisioning implements TenantProvisioningStep, OnModuleInit {
  readonly stepName = 'payment-terms.standard';
  readonly phase = TenantProvisioningPhase.FISCAL_PACKAGE;
  readonly order = TENANT_PROVISIONING_ORDER.PAYMENT_TERMS;

  constructor(
    private readonly registry: TenantProvisioningRegistry,
    private readonly terms: PaymentTermsService,
    private readonly i18n: I18nService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async provision(tenant: ProvisionedTenant, manager: EntityManager): Promise<void> {
    const language = await provisionedBooksLanguage(manager, tenant.id);
    // The phase runs on the transaction that holds the company: not finding it is a caller's bug.
    if (!language) throw new Error(`Company ${tenant.id} is not visible on the provisioning transaction.`);
    await this.terms.seedStandardTerms(tenant.id, language, (key, lang) => this.i18n.translate(key, lang), manager);
  }
}
