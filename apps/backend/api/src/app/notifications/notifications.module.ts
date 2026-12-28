import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Notification } from './entities/notification.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PushNotificationsModule } from '../push-notifications/push-notifications.module';
import { WebsocketsModule } from '../websockets/websockets.module';
import { PushSubscription } from '../push-notifications/entities/push-subscription.entity';
import { ApprovalNotificationsListener } from './listeners/approval-notifications.listener';
import { AiNotificationsListener } from './listeners/ai-notifications.listener';
import { OperationsNotificationsListener } from './listeners/operations-notifications.listener';
import { SecurityNotificationsListener } from './listeners/security-notifications.listener';
import { IntegrationNotificationsListener } from './listeners/integration-notifications.listener';
import { BudgetNotificationsListener } from './listeners/budget-notifications.listener';
import { CustomerAnswerNotificationsListener } from './listeners/customer-answer-notifications.listener';
import { MemberNotices } from './contracts/member-notices.contract';

@Module({
  imports: [
    TypeOrmModule.forFeature([Notification, PushSubscription]),
    PushNotificationsModule,
    WebsocketsModule,
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    { provide: MemberNotices, useExisting: NotificationsService },
    ApprovalNotificationsListener,
    AiNotificationsListener,
    OperationsNotificationsListener,
    SecurityNotificationsListener,
    IntegrationNotificationsListener,
    BudgetNotificationsListener,
    CustomerAnswerNotificationsListener,
  ],
  exports: [NotificationsService, MemberNotices],
})
export class NotificationsModule {}
