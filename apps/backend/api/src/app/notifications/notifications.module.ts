import { Global, Module } from '@nestjs/common';
import { InAppNotices } from '../contracts/notifications/in-app-notices.contract';
import { Notification } from './entities/notification.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PushNotificationsModule } from '../push-notifications/push-notifications.module';
import { WebsocketsModule } from '../websockets/websockets.module';
import { ApprovalNotificationsListener } from './listeners/approval-notifications.listener';
import { AiNotificationsListener } from './listeners/ai-notifications.listener';
import { OperationsNotificationsListener } from './listeners/operations-notifications.listener';
import { IntegrationNotificationsListener } from './listeners/integration-notifications.listener';
import { BudgetNotificationsListener } from './listeners/budget-notifications.listener';
import { CustomerAnswerNotificationsListener } from './listeners/customer-answer-notifications.listener';
import { OverdueInvoicesNotifier } from './overdue-invoices.notifier';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';

/**
 * The notification centre. Global so that {@link InAppNotices} — the port a module of a lower layer
 * notifies through (the subscription's billing notices) — is bound once for the whole application,
 * the way the audit trail's ports are (ARQ-01).
 */
@Global()
@Module({
  imports: [
    TenantDataModule.forFeature([Notification]),
    PushNotificationsModule,
    WebsocketsModule,
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    ApprovalNotificationsListener,
    AiNotificationsListener,
    OperationsNotificationsListener,
    IntegrationNotificationsListener,
    BudgetNotificationsListener,
    CustomerAnswerNotificationsListener,
    OverdueInvoicesNotifier,
    { provide: InAppNotices, useExisting: NotificationsService },
  ],
  exports: [NotificationsService, InAppNotices],
})
export class NotificationsModule {}
