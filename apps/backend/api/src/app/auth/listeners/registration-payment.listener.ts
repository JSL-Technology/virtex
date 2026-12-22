import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { RegistrationCompensationService } from '../services/registration-compensation.service';
import { RegistrationService } from '../services/registration.service';
import { RegistrationPaymentCompletedEvent } from '../../payment/events/registration-payment-completed.event';

/**
 * Bridges a successful signup payment (emitted by the payment webhook) to
 * account creation. Lives in the auth module so payment stays decoupled from
 * auth. Account materialization is idempotent, so this can safely race with the
 * frontend confirm/reconcile call.
 *
 * It fails only while the signup is not settled: neither its account exists nor its charge has been
 * undone. The webhook must not take the event as processed then, and Stripe delivers it again for
 * days: that is what completes a signup the database interrupted, and a refund Stripe did not take.
 */
@Injectable()
export class RegistrationPaymentListener {
  private readonly logger = new Logger(RegistrationPaymentListener.name);

  constructor(
    private readonly registrationService: RegistrationService,
    private readonly compensation: RegistrationCompensationService,
  ) {}

  // `suppressErrors: false`: by default Nest logs what a listener throws and swallows it, so the
  // webhook that awaits this one took every failure for a success and Stripe never tried again.
  @OnEvent('registration.payment_completed', { suppressErrors: false })
  async handle({ pendingRegistrationId, subscription }: RegistrationPaymentCompletedEvent): Promise<void> {
    try {
      await this.registrationService.completePendingRegistration(pendingRegistrationId, subscription);
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      this.logger.error(`Failed to materialize account for pending registration ${pendingRegistrationId}: ${error.message}`);
      // It compensated already; asked again, it answers whether anything is still owed to the customer.
      if (!(await this.compensation.compensate(pendingRegistrationId, subscription.subscriptionId, error))) throw error;
    }
  }
}
