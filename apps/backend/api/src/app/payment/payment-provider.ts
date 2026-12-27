import { Logger } from '@nestjs/common';
import type { Environment } from '../config/environment';
import type { EnvironmentValues } from '../config/variables';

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
export type PaymentProvider = EnvironmentValues['PAYMENT_PROVIDER'];

/**
 * The provider this process uses.
 *
 * Its declaration refuses `simulated` outside development and test, and reading a refused value
 * throws, so no path makes a deployment hand out subscriptions without charging for them.
 */
export function resolvePaymentProvider(config: Environment): PaymentProvider {
  return config.get('PAYMENT_PROVIDER');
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
  config: Environment,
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
