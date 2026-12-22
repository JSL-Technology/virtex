import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { isTransientDatabaseError } from '../../common/database/transient-error';
import { MailService } from '../../mail/mail.service';
import { PendingRegistration, PendingRegistrationStatus } from '../entities/pending-registration.entity';
import { RegistrationPaymentPort } from '../ports/registration-payment.port';

/**
 * Undoing a paid signup whose account could not be created.
 *
 * Payment-first signup charges before the account exists. A failure used to roll the
 * materialisation back and stop: no account, a live subscription that would renew next month, no
 * record that any of it happened, and a screen telling the customer to "sign in in a few minutes"
 * to an account that does not exist. Rolling back undoes nothing at the provider: recording the
 * failure and undoing the charge is the compensating action.
 *
 * Its own failure is contained, because a compensation that can throw turns one bad outcome into two.
 */
@Injectable()
export class RegistrationCompensationService {
  private readonly logger = new Logger(RegistrationCompensationService.name);

  constructor(
    @InjectRepository(PendingRegistration)
    private readonly pendingRegistrationRepository: Repository<PendingRegistration>,
    // RegistrationPaymentPort is provided by PaymentModule and bound to PaymentService there.
    // The port breaks the Auth ↔ Payment cycle: Auth defines the contract it needs, Payment
    // fulfills it. No forwardRef needed because PaymentModule is not imported by AuthModule anymore.
    private readonly paymentService: RegistrationPaymentPort,
    private readonly mailService: MailService,
  ) {}

  /**
   * Undo the charge of a paid signup that could not be completed. Answers whether the signup is
   * settled: its account exists, or its charge has been undone. While it is not, asking again is safe
   * and is how it gets settled.
   *
   * The signup's row decides, never the error. Stripe's webhook and the browser complete the same
   * signup in the same second, so the call that failed may be the one that lost: undoing the charge
   * without asking cancelled, and refunded, the subscription of the account the other had just created.
   *
   *   - `PENDING` becomes `FAILED`, with the reason and the subscription on it. That is final: the
   *     charge is being undone, so no later call may create an account nobody pays for.
   *   - `FAILED` with its charge still held is undone, whoever left it so: a process that died in
   *     between, or a provider that did not answer.
   *   - no row at all is a payment for a signup purged long ago. The payment side tells the one whose
   *     account exists from the one that expired unpaid: it never voids what bills one of ours.
   *
   * A failed row is deliberately NOT deleted: it is the only record that this person paid.
   *
   * A database that failed is not a signup that failed. It stays pending, and both callers try again:
   * the browser's screen in seconds, Stripe by delivering the event nobody told it was processed.
   */
  async compensate(pendingId: string, subscriptionId: string | null, error: Error): Promise<boolean> {
    const failure = { pendingId, subscriptionId, reason: error.message };
    if (isTransientDatabaseError(error)) {
      this.logger.warn({ event: 'registration_materialization_interrupted', ...failure }, 'A paid registration was interrupted; it stays pending.');
      return false;
    }
    try {
      if (!(await this.isChargeHeld(pendingId, subscriptionId, error))) return true;

      this.logger.error(
        { event: 'registration_materialization_failed', ...failure },
        '[BILLING] A paid registration could not be materialised. The customer has been charged.',
      );
      const undone =
        !subscriptionId ||
        (await this.paymentService.voidOrphanedSubscription(subscriptionId, `registration ${pendingId} could not be materialised: ${error.message}`));
      if (undone) await this.recordUndone(pendingId);
      return undone;
    } catch (interruption) {
      this.logger.error(
        { event: 'registration_compensation_interrupted', ...failure },
        `[BILLING] Undoing a paid registration was interrupted, and is taken up again on its next attempt: ${(interruption as Error).message}`,
      );
      return false;
    }
  }

  /** Records that the signup failed, unless it had already ended, and says whether its charge is still to be undone. */
  private async isChargeHeld(pendingId: string, subscriptionId: string | null, error: Error): Promise<boolean> {
    await this.pendingRegistrationRepository.update(
      { id: pendingId, status: PendingRegistrationStatus.PENDING },
      {
        status: PendingRegistrationStatus.FAILED,
        failureReason: error.message.slice(0, 500),
        orphanedSubscriptionId: subscriptionId,
      },
    );
    const pending = await this.pendingRegistrationRepository.findOneBy({ id: pendingId });
    return !pending || (pending.status === PendingRegistrationStatus.FAILED && !pending.chargeUndoneAt);
  }

  /** Two calls may have undone it at once; the one that records it tells the customer, and only once. */
  private async recordUndone(pendingId: string): Promise<void> {
    const { affected } = await this.pendingRegistrationRepository.update({ id: pendingId, chargeUndoneAt: IsNull() }, { chargeUndoneAt: new Date() });
    if (affected) await this.tellCustomer(pendingId);
  }

  /** Once the charge is undone, never before: that is what the message says. */
  private async tellCustomer(pendingId: string): Promise<void> {
    try {
      const pending = await this.pendingRegistrationRepository.findOneBy({ id: pendingId });
      if (pending) await this.mailService.sendRegistrationFailedEmail(pending.email, pending.firstName, pendingId);
    } catch (mailError) {
      this.logger.error(
        { event: 'registration_failure_email_not_sent', pendingId },
        `Could not tell the customer: ${(mailError as Error).message}`,
      );
    }
  }
}
