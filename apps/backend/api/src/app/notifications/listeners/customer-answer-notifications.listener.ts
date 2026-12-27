import { Injectable, Logger } from '@nestjs/common';
import { OnDomainEvent } from '../../common/events/domain-event';
import { DataSource } from 'typeorm';
import { matchLanguage } from '@virtex/shared/types';
import { PERMISSIONS } from '../../shared/permissions';
import { CUSTOMER_REFUSED_DOCUMENT, CustomerRefusedDocumentEvent } from '../../contracts/business-events/customer-answer.events';
import { NotificationsService } from '../notifications.service';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { membersWithPermission } from '../../roles/contracts/member-access.contract';

/**
 * A customer refused a document the company issued to it (QA-16): the refusal was kept and nobody
 * was told, while the document stands until somebody corrects it with a credit note.
 *
 * It reaches whoever can issue that credit note. Published once the refusal is kept; a failure to
 * notify is logged and swallowed, because the refusal still shows on the invoice.
 */
@Injectable()
export class CustomerAnswerNotificationsListener {
  private readonly logger = new Logger(CustomerAnswerNotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dataSource: DataSource,
  ) {}

  @OnDomainEvent(CUSTOMER_REFUSED_DOCUMENT)
  async onRefused(event: CustomerRefusedDocumentEvent): Promise<void> {
    try {
      await runAsTenantJob(this.dataSource, event.organizationId, () => this.announce(event));
    } catch (error) {
      this.logger.warn(
        { event: 'customer_refusal_notice_failed', organizationId: event.organizationId, invoiceId: event.invoiceId },
        `A customer refused a document but nobody could be told: ${(error as Error).message}`,
      );
    }
  }

  private async announce(event: CustomerRefusedDocumentEvent): Promise<void> {
    const recipients = await membersWithPermission(this.dataSource, event.organizationId, PERMISSIONS.INVOICES_CREATE);
    for (const recipient of recipients) {
      await this.notifications.createLocalizedNotification(recipient.id, matchLanguage(recipient.language) ?? 'es', {
        titleKey: 'notifications.customer_refused_document.title',
        bodyKey: event.reason ? 'notifications.customer_refused_document.body_with_reason' : 'notifications.customer_refused_document.body',
        params: { customer: event.customerName ?? event.customerTaxId, document: event.documentNumber, reason: event.reason ?? '' },
        destination: event.invoiceId ? { type: 'invoice', id: event.invoiceId } : { type: 'invoices' },
        organizationId: event.organizationId,
      });
    }
  }
}
