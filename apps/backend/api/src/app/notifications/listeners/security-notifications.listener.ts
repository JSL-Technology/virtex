import { Injectable, Logger } from '@nestjs/common';
import { DEFAULT_LANGUAGE, matchLanguage } from '@virtex/shared/types';
import { SUSPICIOUS_SIGN_IN, type SuspiciousSignInEvent } from '../../auth/events/auth.events';
import { OnDomainEvent } from '../../common/events/domain-event';
import { NotificationsService } from '../notifications.service';

/** What a person must know about their own account. Theirs in every company they belong to. */
@Injectable()
export class SecurityNotificationsListener {
  private readonly logger = new Logger(SecurityNotificationsListener.name);

  constructor(private readonly notifications: NotificationsService) {}

  @OnDomainEvent(SUSPICIOUS_SIGN_IN)
  async onSuspiciousSignIn({ userId, person, place, previousPlace }: SuspiciousSignInEvent): Promise<void> {
    try {
      await this.notifications.createLocalizedNotification(userId, matchLanguage(person.preferredLanguage) ?? DEFAULT_LANGUAGE, {
        titleKey: 'notifications.suspicious_sign_in.title',
        bodyKey: 'notifications.suspicious_sign_in.body',
        params: { place, previousPlace },
        destination: { type: 'settings_account_security' },
      });
    } catch (error) {
      this.logger.error(
        { event: 'suspicious_sign_in_notice_failed', userId },
        `Could not tell somebody of a suspicious sign-in: ${(error as Error).message}`,
      );
    }
  }
}
