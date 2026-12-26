import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { matchLanguage } from '@virtex/shared/types';
import { PERMISSIONS } from '../../shared/permissions';
import { CUSTOMER_REFUSED_DOCUMENT, CustomerRefusedDocumentEvent } from '../../contracts/business-events/customer-answer.events';
import { NotificationsService } from '../notifications.service';
import { membersWithPermission } from '../recipients';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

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
    private readonly db: TenantUnitOfWork,
  ) {}

  @OnEvent(CUSTOMER_REFUSED_DOCUMENT, { async: true })
  async onRefused(event: CustomerRefusedDocumentEvent): Promise<void> {
    try {
      await this.db.run(event.organizationId, () => this.announce(event));
    } catch (error) {
      this.logger.warn(
        { event: 'customer_refusal_notice_failed', organizationId: event.organizationId, invoiceId: event.invoiceId },
        `A customer refused a document but nobody could be told: ${(error as Error).message}`,
      );
    }
  }

  private async announce(event: CustomerRefusedDocumentEvent): Promise<void> {
    const recipients = await membersWithPermission(this.db, event.organizationId, PERMISSIONS.INVOICES_CREATE);
    for (const recipient of recipients) {
      await this.notifications.createLocalizedNotification(recipient.id, matchLanguage(recipient.language) ?? 'es', {
        titleKey: 'notifications.customer_refused_document.title',
        bodyKey: event.reason ? 'notifications.customer_refused_document.body_with_reason' : 'notifications.customer_refused_document.body',
        params: { customer: event.customerName ?? event.customerTaxId, document: event.documentNumber, reason: event.reason ?? '' },
        link: event.invoiceId ? `/invoices/${event.invoiceId}` : '/invoices',
        organizationId: event.organizationId,
      });
    }
  }
}
