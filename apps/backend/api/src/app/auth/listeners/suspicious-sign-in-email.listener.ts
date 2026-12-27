import { Injectable, Logger } from '@nestjs/common';
import { OnDomainEvent } from '../../common/events/domain-event';
import { MailService } from '../../mail/mail.service';
import { SUSPICIOUS_SIGN_IN, type SuspiciousSignInEvent } from '../events/auth.events';

/**
 * The e-mail to whoever owns the account, at the address on it: the one place somebody who got in
 * with a stolen password cannot reach first. The bell says it too, for whoever is already inside
 * (`SecurityNotificationsListener`).
 */
@Injectable()
export class SuspiciousSignInEmailListener {
  private readonly logger = new Logger(SuspiciousSignInEmailListener.name);

  constructor(private readonly mailService: MailService) {}

  @OnDomainEvent(SUSPICIOUS_SIGN_IN)
  async warn({ userId, person, place, previousPlace, at }: SuspiciousSignInEvent): Promise<void> {
    try {
      await this.mailService.sendSuspiciousSignInEmail(person, { place, previousPlace, at });
    } catch (error) {
      this.logger.error(
        { event: 'suspicious_sign_in_email_not_queued', userId },
        `Could not queue the notice of a suspicious sign-in: ${(error as Error).message}`,
      );
    }
  }
}
