import { Injectable, Logger } from '@nestjs/common';
import { OnDomainEvent } from '../../common/events/domain-event';
import { DataSource } from 'typeorm';
import { matchLanguage } from '@virtex/shared/types';
import { API_KEY_EXPIRING, ApiKeyExpiringEvent, WEBHOOK_DISABLED, WEBHOOK_FAILING, WebhookTroubleEvent } from '../../contracts/business-events/integration-health.events';
import { PERMISSIONS } from '../../shared/permissions';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { NotificationsService } from '../notifications.service';
import { membersWithPermission } from '../../roles/contracts/member-access.contract';

/**
 * What needs a person in the company's integrations, told to everyone who may act on it: nobody is
 * at a screen when a program stops working. A failure to notify is logged, never raised.
 */
@Injectable()
export class IntegrationNotificationsListener {
  private readonly logger = new Logger(IntegrationNotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dataSource: DataSource,
  ) {}

  @OnDomainEvent(API_KEY_EXPIRING)
  onApiKeyExpiring(event: ApiKeyExpiringEvent): Promise<void> {
    return this.tell(event.organizationId, {
      titleKey: 'notifications.api_key_expiring.title',
      bodyKey: 'notifications.api_key_expiring.body',
      params: { name: event.name, hint: event.hint, date: event.expiresAt },
    });
  }

  @OnDomainEvent(WEBHOOK_FAILING)
  onWebhookFailing(event: WebhookTroubleEvent): Promise<void> {
    return this.tell(event.organizationId, {
      titleKey: 'notifications.webhook_failing.title',
      bodyKey: 'notifications.webhook_failing.body',
      params: { name: event.name, date: event.since },
    });
  }

  @OnDomainEvent(WEBHOOK_DISABLED)
  onWebhookDisabled(event: WebhookTroubleEvent): Promise<void> {
    return this.tell(event.organizationId, {
      titleKey: 'notifications.webhook_disabled.title',
      bodyKey: 'notifications.webhook_disabled.body',
      params: { name: event.name, date: event.since },
    });
  }

  private async tell(organizationId: string, message: { titleKey: string; bodyKey: string; params: Record<string, unknown> }): Promise<void> {
    try {
      await runAsTenantJob(this.dataSource, organizationId, async () => {
        for (const recipient of await membersWithPermission(this.dataSource, organizationId, PERMISSIONS.INTEGRATIONS_MANAGE)) {
          await this.notifications.createLocalizedNotification(recipient.id, matchLanguage(recipient.language) ?? 'es', {
            ...message,
            destination: { type: 'settings_integrations' },
            organizationId,
          });
        }
      });
    } catch (error) {
      this.logger.error({ event: 'integration_notice_failed', organizationId, titleKey: message.titleKey }, (error as Error).message);
    }
  }
}
