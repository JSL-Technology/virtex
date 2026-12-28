import { bpsAsPercent } from './till-discounts';

it('reads a cashier’s discount limit as the percentage a person reads', () => {
  expect([1000, 1250, 0].map(bpsAsPercent)).toEqual([10, 12.5, 0]);
});
