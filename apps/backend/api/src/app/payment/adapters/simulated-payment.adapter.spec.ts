import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RegisterConfirmDto } from '../../auth/dto/register-confirm.dto';
import { ConfirmCheckoutDto } from '../dto/payment.dto';
import { SimulatedPaymentAdapter } from './simulated-payment.adapter';

/**
 * The simulated provider exists so that signing up and buying a plan work end to end without
 * Stripe. The route that confirms a plan only took Stripe's `cs_…`, so what this provider hands out
 * was refused before reaching it, and the plan bought in development never came into force.
 */
describe('SimulatedPaymentAdapter', () => {
  const organizations = { findOne: jest.fn().mockResolvedValue({ id: 'org-1', subscriptionStatus: 'active' }) };
  const adapter = new SimulatedPaymentAdapter(organizations as never, {} as never, {} as never, {} as never);

  const sessionOf = (url: string) => new URL(url).searchParams.get('session_id') as string;
  const refusals = (dto: new () => object, sessionId: string) => validateSync(plainToInstance(dto, { sessionId }));

  it('hands out sessions the routes that confirm them accept', async () => {
    const email = `${'a'.repeat(64)}@${'b'.repeat(180)}.example.test`;
    const bought = await adapter.startPlanChange({
      organizationId: 'org-1',
      priceId: adapter.priceIdFor({ slug: 'enterprise' }, 'monthly' as never) as string,
      userEmail: email,
      actorUserId: 'user-1',
      successUrl: 'https://app.example.test/settings/billing?session_id={CHECKOUT_SESSION_ID}',
    } as never);

    const sessionId = sessionOf(bought.url);
    expect(refusals(ConfirmCheckoutDto, sessionId)).toEqual([]);
    expect(refusals(RegisterConfirmDto, sessionId)).toEqual([]);
  });

  it.each(['../customers/cus_1', 'cs_1?expand[]=customer', 'cs_1\nx', 'x'.repeat(2049)])('refuses what is not a plain token: %#', (sessionId) => {
    expect(refusals(ConfirmCheckoutDto, sessionId)).toHaveLength(1);
    expect(refusals(RegisterConfirmDto, sessionId)).toHaveLength(1);
  });
});
