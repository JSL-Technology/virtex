import { signupPaidBy } from './signup-checkout';

describe('signupPaidBy', () => {
  const subscription = { id: 'sub_1', status: 'trialing', current_period_end: 1_700_000_000 } as never;
  const checkout = (session: object, type = 'checkout.session.completed') => ({ id: 'evt_1', type, data: { object: session } }) as never;
  const session = { customer: 'cus_1', metadata: { planSlug: 'pro', pendingRegistrationId: 'pending-1' } };

  it('names the pending registration and what the provider says of its subscription', () => {
    expect(signupPaidBy(checkout(session), subscription)).toEqual({
      pendingRegistrationId: 'pending-1',
      subscription: { customerId: 'cus_1', subscriptionId: 'sub_1', status: 'trialing', currentPeriodEnd: new Date(1_700_000_000 * 1000) },
    });
  });

  it.each([
    ['another event', checkout(session, 'customer.subscription.updated'), subscription],
    ['a checkout of an organization', checkout({ customer: 'cus_1', metadata: { organizationId: 'org-1' } }), subscription],
    ['a checkout without metadata', checkout({ customer: 'cus_1' }), subscription],
    ['a checkout without a customer', checkout({ ...session, customer: null }), subscription],
    ['a checkout without a subscription', checkout(session), null],
  ])('is no signup: %s', (_what, event, of) => {
    expect(signupPaidBy(event, of)).toBeNull();
  });
});
