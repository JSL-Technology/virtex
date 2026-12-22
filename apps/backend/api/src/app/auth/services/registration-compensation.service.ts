import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MailService } from '../../mail/mail.service';
import { PendingRegistration, PendingRegistrationStatus } from '../entities/pending-registration.entity';
import { RegistrationPaymentPort } from '../ports/registration-payment.port';

/**
 * Undoing a paid signup whose account could not be created.
 *
 * Payment-first signup charges before the account exists, so a materialisation that fails leaves a
 * customer who paid for nothing. Rolling the transaction back does not undo that: the charge is at
 * the provider.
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
   * Mark a paid signup as unrecoverable and undo its charge.
   *
   * Leaves the row in `FAILED` with the reason and the subscription id on it, so the charge is a
   * work item somebody can resolve rather than an invisible loss. The row is deliberately NOT
   * deleted: it is the only record that this person paid.
   */
  async compensate(pendingId: string, subscriptionId: string | null, error: Error): Promise<void> {
    this.logger.error(
      {
        event: 'registration_materialization_failed',
        pendingId,
        subscriptionId,
        reason: error.message,
      },
      '[BILLING] A paid registration could not be materialised. The customer has been charged.',
    );

    try {
      await this.pendingRegistrationRepository.update(
        { id: pendingId, status: PendingRegistrationStatus.PENDING },
        {
          status: PendingRegistrationStatus.FAILED,
          failureReason: error.message.slice(0, 500),
          orphanedSubscriptionId: subscriptionId,
        },
      );
    } catch (updateError) {
      this.logger.error(
        { event: 'registration_failure_not_recorded', pendingId },
        `Could not record the failure: ${(updateError as Error).message}`,
      );
    }

    if (subscriptionId) {
      await this.paymentService.voidOrphanedSubscription(
        subscriptionId,
        `registration ${pendingId} could not be materialised: ${error.message}`,
      );
    }

    const pending = await this.pendingRegistrationRepository.findOne({ where: { id: pendingId } });
    if (pending) {
      try {
        await this.mailService.sendRegistrationFailedEmail(pending.email, pending.firstName, pendingId);
      } catch (mailError) {
        this.logger.error(
          { event: 'registration_failure_email_not_sent', pendingId },
          `Could not tell the customer: ${(mailError as Error).message}`,
        );
      }
    }
  }
}
