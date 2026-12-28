import { validate } from 'class-validator';
import { LARGEST_QUANTITY, LARGEST_UNIT_PRICE, quantityField, unitPriceField } from '@virtex/shared/money';
import { IsQuantity, IsUnitPrice } from './quantity';

class Line {
  @IsQuantity()
  quantity: unknown = 1;

  @IsQuantity('from-none')
  counted: unknown = 0;

  @IsQuantity('change')
  change: unknown = 0;

  @IsUnitPrice()
  unitPrice: unknown = 0;

  @IsUnitPrice('some')
  rate: unknown = 1;
}

const refusals = async (given: Partial<Line>) =>
  (await validate(Object.assign(new Line(), given))).flatMap((error) => Object.values(error.constraints ?? {}));

describe('a quantity and a price per unit of a request', () => {
  it.each([0.000001, 0.375, 2.5, 1.18, LARGEST_QUANTITY])('takes %p of something', async (quantity) => {
    expect(await refusals({ quantity, counted: quantity, change: -quantity })).toEqual([]);
  });

  it.each([0, 0.000001, 10.333333, 15_000_000_000, LARGEST_UNIT_PRICE])('takes a price of %p', async (unitPrice) => {
    expect(await refusals({ unitPrice })).toEqual([]);
  });

  // Each document said it with a limit of its own: «mínimo 0» to who had written 0, or a server error.
  it.each<[Partial<Line>, string]>([
    [{ quantity: 0 }, 'validation.constraints.is_positive'],
    [{ quantity: -1 }, 'validation.constraints.is_positive'],
    [{ counted: -1 }, 'validation.constraints.min|{"min":0}'],
    [{ unitPrice: -0.01 }, 'validation.constraints.min|{"min":0}'],
    [{ rate: 0 }, 'validation.constraints.is_positive'],
    [{ quantity: 0.1234567 }, 'validation.constraints.six_decimals'],
    [{ unitPrice: 0.1234567 }, 'validation.constraints.six_decimals'],
    [{ quantity: 1_000_000_000 }, 'validation.constraints.max|{"max":999999999}'],
    [{ unitPrice: 1_000_000_000_000 }, 'validation.constraints.max|{"max":999999999999}'],
    [{ quantity: '2' }, 'validation.constraints.is_number'],
    [{ quantity: Number.NaN }, 'validation.constraints.is_number'],
    [{ quantity: undefined }, 'validation.constraints.is_number'],
  ])('refuses %p, and says which is the problem', async (given, message) => {
    expect(await refusals(given)).toEqual([message]);
  });

  it('admits exactly what the form asks for', async () => {
    for (const value of [-1, 0, 0.000001, 0.0000001, 0.375, 1e9, 1e12, LARGEST_QUANTITY, LARGEST_UNIT_PRICE]) {
      expect([value, (await refusals({ quantity: value })).length === 0]).toEqual([value, quantityField()({ value }) === null]);
      expect([value, (await refusals({ unitPrice: value })).length === 0]).toEqual([value, unitPriceField()({ value }) === null]);
    }
  });
});
