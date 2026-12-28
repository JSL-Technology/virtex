import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InvoicesModule } from '../invoices/invoices.module';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WorkflowEngineModule } from '../workflow-engine/workflow-engine.module';
import { CollectionActivity } from './entities/collection-activity.entity';
import { CollectionsService } from './collections.service';
import { CollectionsController } from './collections.controller';
import { CollectionsCopilotTools } from './collections.copilot-tools';
import { CollectionsWorkflowActions } from './collections.workflow-actions';
import { AutomaticRemindersService } from './automatic-reminders.service';
import { AutomaticRemindersScheduler } from './automatic-reminders.scheduler';
import { OverdueInvoicesNotifier } from './overdue-invoices.notifier';

/**
 * Sales › Collections: the ranked worklist, what was done to collect, the payment reminders — the
 * ones a person sends and the ones the company's schedule sends on its own — and the daily notice of
 * what has fallen overdue. Reads invoices and
 * customers (its own domain); the payment likelihoods come from the AI module through
 * `PaymentLikelihoodRegistry`, and the assistant's note through `AiAssistPort`, on the plans that
 * include it (`ai_collections`).
 */
@Module({
  imports: [TypeOrmModule.forFeature([CollectionActivity]), InvoicesModule, MailModule, NotificationsModule, WorkflowEngineModule],
  controllers: [CollectionsController],
  providers: [
    CollectionsService,
    CollectionsCopilotTools,
    CollectionsWorkflowActions,
    AutomaticRemindersService,
    AutomaticRemindersScheduler,
    OverdueInvoicesNotifier,
  ],
  exports: [CollectionsService],
})
export class CollectionsModule {}
