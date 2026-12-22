import { periodEndOf, subscriptionIdOf } from './stripe-objects';

describe('reading Stripe objects across API versions', () => {
  /**
   * `current_period_end` lived on the subscription root through the 2025-01 API and moved onto
   * each item afterwards. Reading only the root yields `undefined`, and `new Date(undefined *
   * 1000)` is an Invalid Date that TypeORM writes happily — so the renewal date silently became
   * null and every period calculation downstream drifted.
   */
  it('reads the period end from the subscription root', () => {
    expect(periodEndOf({ current_period_end: 1_700_000_000 } as never)).toEqual(new Date(1_700_000_000 * 1000));
  });

  it('reads the period end from the items when the root has none', () => {
    const periodEnd = periodEndOf({
      items: { data: [{ current_period_end: 1_700_000_000 }, { current_period_end: 1_800_000_000 }] },
    } as never);

    // The latest wins: a subscription with several items renews when its last item does.
    expect(periodEnd).toEqual(new Date(1_800_000_000 * 1000));
  });

  it('returns null rather than an Invalid Date when neither shape carries one', () => {
    expect(periodEndOf({ items: { data: [] } } as never)).toBeNull();
  });

  it.each([
    [{ subscription: 'sub_1' }, 'sub_1'],
    [{ subscription: { id: 'sub_2' } }, 'sub_2'],
    [{ parent: { subscription_details: { subscription: 'sub_3' } } }, 'sub_3'],
    [{ parent: { subscription_details: { subscription: { id: 'sub_4' } } } }, 'sub_4'],
    [{}, null],
  ])('finds the subscription id in %j', (invoice, expected) => {
    expect(subscriptionIdOf(invoice as never)).toBe(expected);
  });
});
