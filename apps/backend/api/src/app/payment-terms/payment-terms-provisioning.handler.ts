import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { I18nService } from '../i18n/i18n.service';
import { provisionedBooksLanguage } from '../organizations/contracts/books-language.contract';
import { runAsTenantJob } from '../shared/tenancy/tenant-job';
import { ORGANIZATION_CREATED, type OrganizationCreatedEvent } from '../organizations/events/organization-created.event';
import { PaymentTermsService } from './payment-terms.service';

/**
 * A new company starts with the standard payment terms (ARQ-11), seeded by the module that owns
 * them when the company is created — the same event the books are provisioned on.
 *
 * It used to be one more raw INSERT in the platform's tenant seed, writing finance's tables from
 * outside finance; accounting cannot call it either (it may not depend on finance). Here the owner
 * writes its own tables, through its own entities, in its own transaction.
 */
@Injectable()
export class PaymentTermsProvisioningHandler {
  private readonly logger = new Logger(PaymentTermsProvisioningHandler.name);

  constructor(
    private readonly terms: PaymentTermsService,
    private readonly i18n: I18nService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  @OnEvent(ORGANIZATION_CREATED)
  async onOrganizationCreated(event: OrganizationCreatedEvent): Promise<void> {
    try {
      await this.provision(event.organizationId);
    } catch (error) {
      // The company exists and keeps working: with no term, a document falls due on its issue
      // date. The message names the remedy instead of leaving a bare error.
      this.logger.error(
        `No se pudieron crear los términos de pago estándar de ${event.organizationId}: ${(error as Error).message}. ` +
          'Se pueden crear desde Contabilidad › Términos de pago.',
        (error as Error).stack,
      );
    }
  }

  /** Seed the standard terms for one company, in its context. Returns how many were created. */
  provision(organizationId: string): Promise<number> {
    return runAsTenantJob(this.dataSource, organizationId, () =>
      this.dataSource.transaction(async (manager) => {
        const language = await provisionedBooksLanguage(manager, organizationId);
        // An id that is not (or no longer) a company: nothing to seed.
        if (!language) return 0;
        return this.terms.seedStandardTerms(organizationId, language, (key, lang) => this.i18n.translate(key, lang), manager);
      }),
    );
  }
}

