import * as Joi from 'joi';
import { byEnvironment, flag, given, oneOf, optionalInDevelopment, perhaps, text, whole } from '../variable';

/** What the platform charges for itself. */
export const BILLING_VARIABLES = {
  PAYMENT_PROVIDER: given(
    'Who charges the subscriptions: `stripe`, or `simulated`, which completes a payment without charging and only ' +
      'development and test may use. In development, Stripe as soon as it has a key.',
    byEnvironment(
      oneOf('stripe', 'simulated').when('STRIPE_SECRET_KEY', {
        is: Joi.exist(),
        then: Joi.any().default('stripe'),
        otherwise: Joi.any().default('simulated'),
      }),
      oneOf('stripe', 'simulated')
        .invalid('simulated')
        .default('stripe')
        .messages({ 'any.invalid': 'PAYMENT_PROVIDER=simulated cannot be used outside development/test.' }),
    ),
  ),
  STRIPE_SECRET_KEY: perhaps('The secret key of Stripe (`sk_…`), not the publishable one: https://dashboard.stripe.com/apikeys.', optionalInDevelopment().empty('')),
  STRIPE_WEBHOOK_SECRET: perhaps('What Stripe signs its notices with (`whsec_…`): https://dashboard.stripe.com/webhooks.', optionalInDevelopment().empty('')),
  STRIPE_PRICE_STARTER: perhaps(
    'The Stripe Price of the Starter plan, by the month (`price_…`). Without its price a plan is shown and cannot be bought.',
    optionalInDevelopment().empty(''),
  ),
  STRIPE_PRICE_PRO: perhaps('The Stripe Price of the Professional plan, by the month.', optionalInDevelopment().empty('')),
  STRIPE_PRICE_ENTERPRISE: perhaps('The Stripe Price of the Enterprise plan, by the month.', optionalInDevelopment().empty('')),
  STRIPE_PRICE_STARTER_ANNUAL: perhaps('The Stripe Price of the Starter plan, by the year. Paying by the year is offered only for the plans that have one.', text()),
  STRIPE_PRICE_PRO_ANNUAL: perhaps('The Stripe Price of the Professional plan, by the year.', text()),
  STRIPE_PRICE_ENTERPRISE_ANNUAL: perhaps('The Stripe Price of the Enterprise plan, by the year.', text()),
  STRIPE_TAX_ENABLED: given(
    'Let Stripe work out the tax of the subscription. It needs the Stripe account to have its registered address.',
    byEnvironment(flag(false), flag(true)),
  ),
  SAAS_BASE_CURRENCY: given(
    'The currency the platform charges in where a market has no price of its own.',
    Joi.string().uppercase().length(3).default('USD'),
  ),
  SAAS_TRIAL_DAYS: perhaps('Days of trial of a new subscription, from 0 to 365. Unset: none.', Joi.number().empty('').integer().min(0).max(365)),
  SAAS_GRACE_PERIOD_DAYS: given('Days a company keeps working after a payment fails.', whole(5, { min: 0, max: 90 })),
};
