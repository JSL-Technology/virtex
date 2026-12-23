import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isDevLikeEnvironment } from '../config/environment';

/**
 * Which payment processor backs subscriptions.
 *
 * - `stripe`: the real processor. The only value a deployment accepts.
 * - `simulated`: development and test only. Checkouts complete immediately without charging
 *   anything, so signup, plan changes and the billing screen can be exercised end to end on a
 *   machine with no Stripe account. Before it existed a local run could not create an account
 *   through the interface at all: the last step answered with a generic error because the plan had
 *   no Stripe price.
 */
export type PaymentProvider = 'stripe' | 'simulated';

export const PAYMENT_PROVIDERS: readonly PaymentProvider[] = ['stripe', 'simulated'];

/**
 * The provider this process uses.
 *
 * `env.validation.ts` already refuses `simulated` outside development and test; this repeats the
 * rule at the point of use so that no configuration path, however it was reached, can make a
 * deployment hand out subscriptions without charging for them.
 */
export function resolvePaymentProvider(config: ConfigService): PaymentProvider {
  if (!isDevLikeEnvironment()) return 'stripe';
  const configured = config.get<string>('PAYMENT_PROVIDER');
  if (configured === 'stripe' || configured === 'simulated') return configured;
  return config.get<string>('STRIPE_SECRET_KEY') ? 'stripe' : 'simulated';
}

/**
 * The gateway this process charges through, chosen once at boot and published for monitoring.
 *
 * `payment_provider_info{provider}` is 1 for the active provider. The rules above make `simulated`
 * unreachable in a deployment; this is what tells an operator if one ever runs it anyway — a box
 * started with `NODE_ENV=development` by mistake hands out subscriptions without charging, and
 * nothing else would say so (IAM-P2).
 */
export function choosePaymentGateway<T>(
  config: ConfigService,
  gateways: Readonly<Record<PaymentProvider, T>>,
  providerInfo: { labels(provider: PaymentProvider): { set(value: number): void } },
): T {
  const provider = resolvePaymentProvider(config);
  providerInfo.labels(provider).set(1);
  // Said here, where it is chosen: each adapter is built whichever one is in force, and the
  // simulated one used to announce itself on a machine that was talking to Stripe.
  if (provider === 'simulated') {
    new Logger('PaymentProvider').warn(
      { event: 'payment_provider_simulated' },
      'Payment provider: simulated. Checkouts complete without charging. Set PAYMENT_PROVIDER=stripe and the STRIPE_* variables to use Stripe.',
    );
  }
  return gateways[provider];
}
