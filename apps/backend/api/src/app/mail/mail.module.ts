import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MailService } from './mail.service';
import { MailProcessor } from './mail.processor';
import { MailRenderer } from './mail-renderer';
import { MailTransport } from './mail-transport';
import { FrontendUrlService } from './frontend-url.service';
import { MAIL_QUEUE } from './mail.queue';

@Module({
  imports: [BullModule.registerQueue({ name: MAIL_QUEUE })],
  providers: [MailService, MailProcessor, MailRenderer, MailTransport, FrontendUrlService],
  exports: [MailService, FrontendUrlService],
})
export class MailModule {}
