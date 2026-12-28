import { Injectable, Logger } from '@nestjs/common';
import { OnDomainEvent } from '../../common/events/domain-event';
import { MailService } from '../../mail/mail.service';
import { USER_REGISTERED, type UserRegisteredEvent } from '../events/user-registered.event';

/**
 * The welcome email.
 *
 * ## Why a listener and not a line in `RegistrationService`
 *
 * Sending it inline would put it on the critical path of a paid signup: the person has already
 * been charged, and a mail failure at that point must not decide whether the account exists.
 * Greeting somebody is something that happens *because* a company was created, not something the
 * company needs in order to exist.
 *
 * ## Why only a new identity
 *
 * An existing customer registering their second company is not a new customer. They get
 * `organization-added`, which tells them what actually changed.
 *
 * ## Why the failure is swallowed
 *
 * A welcome is a courtesy. `MailService` enqueues rather than sends, so the only thing that can
 * throw here is the queue itself being unreachable — and the account is already committed and
 * usable at that point.
 */
@Injectable()
export class WelcomeEmailListener {
  private readonly logger = new Logger(WelcomeEmailListener.name);

  constructor(private readonly mailService: MailService) {}

  @OnDomainEvent(USER_REGISTERED)
  async greet({ organizationId, organizationName, person, isNewIdentity }: UserRegisteredEvent): Promise<void> {
    try {
      if (isNewIdentity) await this.mailService.sendWelcomeEmail(person, organizationName);
      else await this.mailService.sendAddedToOrganizationEmail(person, organizationName);
    } catch (error) {
      this.logger.warn(
        { event: 'welcome_email_not_queued', organizationId },
        `Could not queue the welcome email: ${(error as Error).message}`,
      );
    }
  }
}
