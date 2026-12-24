import { applyDecorators } from '@nestjs/common';
import { Matches, MaxLength } from 'class-validator';

/** Long enough for the signed session of the simulated provider, which carries its own claims. */
const LONGEST = 2048;

/**
 * The checkout session a browser brings back from the payment provider.
 *
 * What it looks like inside is the provider's business. The route used to ask for Stripe's `cs_`
 * and 255 characters, and refused every session of the simulated provider: buying a plan in
 * development was never recorded. Here it only has to be a short, plain token; the adapter in force
 * is the one that says whether it knows it.
 */
export function IsCheckoutSessionId(message: string): PropertyDecorator {
  return applyDecorators(MaxLength(LONGEST, { message }), Matches(/^[A-Za-z0-9_.-]+$/, { message }));
}
