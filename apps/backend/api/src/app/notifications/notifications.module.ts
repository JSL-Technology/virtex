import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Notification } from './entities/notification.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { MailModule } from '../mail/mail.module';
import { PushNotificationsModule } from '../push-notifications/push-notifications.module';
import { WebsocketsModule } from '../websockets/websockets.module';
import { PushSubscription } from '../push-notifications/entities/push-subscription.entity';
import { ApprovalNotificationsListener } from './listeners/approval-notifications.listener';
import { AiNotificationsListener } from './listeners/ai-notifications.listener';
import { NoticesListener } from './listeners/notices.listener';
import { OperationsNotificationsListener } from './listeners/operations-notifications.listener';
import { FilingDeadlineNotificationsListener } from './listeners/filing-deadline-notifications.listener';
import { IntegrationNotificationsListener } from './listeners/integration-notifications.listener';
import { BudgetNotificationsListener } from './listeners/budget-notifications.listener';
import { CustomerAnswerNotificationsListener } from './listeners/customer-answer-notifications.listener';
import { PublishedDataNotificationsListener } from './listeners/published-data-notifications.listener';
import { TaxpayerRegistryNotificationsListener } from './listeners/taxpayer-registry-notifications.listener';
import { OverdueInvoicesNotifier } from './overdue-invoices.notifier';

@Module({
  imports: [
    TypeOrmModule.forFeature([Notification, PushSubscription]),
    MailModule,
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
    FilingDeadlineNotificationsListener,
    NoticesListener,
    PublishedDataNotificationsListener,
    TaxpayerRegistryNotificationsListener,
    OverdueInvoicesNotifier,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
