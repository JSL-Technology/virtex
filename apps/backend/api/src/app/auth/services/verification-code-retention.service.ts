import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { VerificationCodeStore } from './verification-code-store';

/**
 * Removes the one-time codes nobody will use.
 *
 * A code sent and never typed stayed in `verification_codes` for good, with the address or phone it
 * was sent to: nothing read its expiry to remove it. A code serves for minutes
 * (`AUTH_MFA_CODE_EXPIRATION`); an hour after it expired its purpose is gone, and so must the
 * personal data it holds (GDPR Art. 5(1)(e), LGPD Art. 16, Ley 172-13). The hour keeps the "code
 * expired" answer for someone who types one a little late.
 */
@Injectable()
export class VerificationCodeRetentionService {
  private readonly logger = new Logger(VerificationCodeRetentionService.name);

  constructor(private readonly codes: VerificationCodeStore) {}

  @Cron(CronExpression.EVERY_HOUR)
  @ExclusiveJob('auth.verification-code-retention')
  async purgeExpired(): Promise<void> {
    const removed = await this.codes.purgeExpired();
    if (removed > 0) {
      this.logger.log({ event: 'verification_codes_purged', removed }, `Purged ${removed} expired verification code(s).`);
    }
  }
}
