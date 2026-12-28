import { Injectable } from '@nestjs/common';
import { ServiceUnavailableError } from '../../i18n/localized.exception';

/** The subscription a checkout paid for, as the payment provider states it. */
export interface PaidSubscription {
  customerId: string;
  subscriptionId: string | null;
  status: string;
  currentPeriodEnd: Date | null;
}

export interface PaidSignupSettler {
  /**
   * Turns a paid signup into an account, or — when that cannot be — cancels and returns what was
   * paid. Resolves when either is done and written down; rejects while neither is, so whoever asked
   * asks again. Safe to ask twice.
   */
  settlePaidSignup(signupId: string, subscription: PaidSubscription): Promise<'created' | 'refunded'>;
}

/**
 * How the payment side hands identity a signup somebody has paid for, without depending on it.
 *
 * It was an event with one listener, and an event cannot answer: Nest logs what a listener throws and
 * tells the announcer nothing. The webhook therefore recorded itself as processed when the account
 * had not been created, and its comment — «Stripe delivers it again» — was never true. Somebody's
 * money needs an answer, so it is asked for, and a server with nobody to give it refuses the webhook.
 */
@Injectable()
export class PaidSignupRegistry {
  private settler: PaidSignupSettler | null = null;

  provide(settler: PaidSignupSettler): void {
    this.settler = settler;
  }

  async settle(signupId: string, subscription: PaidSubscription): Promise<'created' | 'refunded'> {
    if (!this.settler) throw new ServiceUnavailableError('payment.paid_signup_nobody_settles');
    return this.settler.settlePaidSignup(signupId, subscription);
  }
}
