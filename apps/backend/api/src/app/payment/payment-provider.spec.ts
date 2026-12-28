import { Logger } from '@nestjs/common';
import { choosePaymentGateway } from './payment-provider';
import { environmentWith } from '../config/testing/environment';

/**
 * The gateway a process charges through, and the signal that tells an operator which (IAM-P2).
 *
 * The configuration rules make the simulated provider unreachable in a deployment. What they cannot
 * stop is a deployment started with `NODE_ENV=development` by mistake — and that box would hand out
 * subscriptions without charging, with nothing to say so. `payment_provider_info` is what an alert
 * watches.
 */
describe('choosePaymentGateway', () => {
  const gauge = () => {
    const set = jest.fn();
    return { labels: jest.fn(() => ({ set })), set };
  };
  const gateways = { stripe: 'stripe-adapter', simulated: 'simulated-adapter' };

  it('publishes the simulated provider, so a deployment running it can be alerted on', () => {
    const info = gauge();

    expect(choosePaymentGateway(environmentWith({}), gateways, info)).toBe('simulated-adapter');
    expect(info.labels).toHaveBeenCalledWith('simulated');
    expect(info.set).toHaveBeenCalledWith(1);
  });

  it('announces the simulated provider only when it is the one in force', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    choosePaymentGateway(environmentWith({ STRIPE_SECRET_KEY: 'sk_test_x' }), gateways, gauge());
    expect(warn).not.toHaveBeenCalled();
    choosePaymentGateway(environmentWith({}), gateways, gauge());
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('a deployment charges through Stripe, and one that asks for anything else does not start', () => {
    const info = gauge();

    expect(choosePaymentGateway(environmentWith({ NODE_ENV: 'production' }), gateways, info)).toBe('stripe-adapter');
    expect(info.labels).toHaveBeenCalledWith('stripe');
    const asking = environmentWith({ NODE_ENV: 'production', PAYMENT_PROVIDER: 'simulated' });
    expect(() => choosePaymentGateway(asking, gateways, gauge())).toThrow(/PAYMENT_PROVIDER/);
    expect(() => asking.assertComplete()).toThrow(/PAYMENT_PROVIDER/);
  });
});
