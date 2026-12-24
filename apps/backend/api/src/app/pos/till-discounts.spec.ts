import { bpsAsPercent, exceedsCashierDiscountLimit } from './till-discounts';

/** The cashier's discount limit (audit 2026-11-07, INV-04). */
describe('exceedsCashierDiscountLimit', () => {
  it('allows up to the limit, to the cent, and refuses a cent past it', () => {
    // 10 % of 20.00 is 2.00.
    expect(exceedsCashierDiscountLimit(2, 20, 1000)).toBe(false);
    expect(exceedsCashierDiscountLimit(2.01, 20, 1000)).toBe(true);
  });

  it('rounds the allowance up: a ticket discount spread to the cent is not refused for that cent', () => {
    // 10 % of 3.33 is 0.333; a line that took 0.34 of a 10 % ticket discount stays within it.
    expect(exceedsCashierDiscountLimit(0.34, 3.33, 1000)).toBe(false);
    expect(exceedsCashierDiscountLimit(0.35, 3.33, 1000)).toBe(true);
  });

  it('with no limit of their own every discount is a supervisor’s; with 100 % none is', () => {
    expect(exceedsCashierDiscountLimit(0.01, 1000, 0)).toBe(true);
    expect(exceedsCashierDiscountLimit(1000, 1000, 10_000)).toBe(false);
  });

  it('no discount never needs anyone', () => {
    expect(exceedsCashierDiscountLimit(0, 1000, 0)).toBe(false);
  });

  it('reads a limit as the percentage a person reads', () => {
    expect(bpsAsPercent(1000)).toBe(10);
    expect(bpsAsPercent(1250)).toBe(12.5);
    expect(bpsAsPercent(0)).toBe(0);
  });
});
